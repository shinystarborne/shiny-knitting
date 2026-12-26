import { ROBOT } from "../ai/describe-run";
import { api, isLive, toBytes, STATUSES, type AiSettingsView, type HighlightSettings, type Pattern, type Pin, type Project, type SuggestionResult } from "../api";
import { EpubView } from "./epub";
import { askChoice, askForm, askText, customDialog, dialogOpen, say } from "../dialogs";
import { askPages, keepOpen } from "../views/cheatsheets";
import { closestEl, dom } from "../dom";
import { HighlightLine } from "./highlight";
import { MarkLayer, MARK_COLOURS, type MarkTool } from "./marks";
import { PinLayer } from "./pins";
import { ContentsPanel } from "./contents";
import { SearchBar } from "./search";
import { sizeLabel, sizesOf } from "./sizes";
import { PdfView, type RenderedDoc } from "./pdf";
import { AbbrTips } from "./abbr-tips";
import { RowCounter } from "./counter";
import { ProjectPanel } from "./project-panel";
import { isCapturing } from "./keys";
import { normalRotation } from "./rotation";
import { savePagesDialog } from "./save-pages-dialog";
import { scanOne } from "../ai/scan";
import { blobBytes, extractFromDocument, forgetCover, prepareBoardImage, prepareChosenImage, saveCover } from "../covers";
import { showNotice } from "../notice";
import { needsText } from "../views/yarn-ideas";

export type Layout = "focus" | "split";

/** The tallest line its slider makes, in pixels: past any chart row, and still fine to set. The number box goes on. */
const LINE_HEIGHT_SLIDER_MAX = 120;

/**
 * The reading screen: document on one side, tools on the other, with a layout
 * toggle because a chart wants more document width and a text page benefits
 * from the notes being visible at the same time.
 */
/**
 * A reader shown inside something else -- a project's page -- rather than as
 * its own screen. It has no way back, no layout switch and no side pane: the
 * page around it has the notes, and the row counter is the page's own,
 * handed in, so counting on either one is counting on both.
 */
export interface EmbeddedReader {
  /** The page's counter; with none, there is no line either (a pattern beside another). */
  counter?: RowCounter;
  /** Shown beside another pattern: closing it is the other reader's. */
  beside?: { close(): void };
  /** The project whose page it is on: a pin goes on its board. */
  projectId?: string;
  /** Something was put on the page's board from the pattern. */
  boardChanged?: () => void;
}

export class ReaderView {
  /**
   * The shared screen the reader is mounted into.
   *
   * The reader builds its own element inside it rather than writing straight
   * into the screen. That matters: every listener this view adds is attached
   * to its own element, so mounting a second reader cannot leave a stale
   * listener behind to act on the new one's clicks.
   */
  private screen: HTMLElement;
  private root!: HTMLElement;
  private pattern: Pattern;
  private layout: Layout;

  private scroller!: HTMLElement;
  private doc: RenderedDoc | null = null;
  private highlight: HighlightLine | null = null;
  private marks: MarkLayer | null = null;
  /** The floating pin cards. Null until the document has loaded. */
  private pins: PinLayer | null = null;
  /** Abbreviations in the text explained when pointed at (a PDF's). */
  private abbrTips: AbbrTips | null = null;
  /** The outline and bookmarks panel. Null until the document has loaded. */
  private contents: ContentsPanel | null = null;
  /** Search inside the PDF. Null until loaded, and for an EPUB. */
  private search: SearchBar | null = null;
  private counter: RowCounter | null = null;
  private projectPanel: ProjectPanel | null = null;
  private settings: HighlightSettings | null = null;

  /** Guards against writing a stale scroll position after the user navigates. */
  private saveTimer: number | null = null;
  /**
   * Debounces writes of the notes textarea. Separate from `saveTimer`: sharing
   * one timer meant typing then scrolling within the debounce window silently
   * discarded the pending notes write.
   */
  private notesTimer: number | null = null;
  /** Set when the reader is shown inside a project's page. */
  private embedded: EmbeddedReader | null;
  /** Click-outside dismissal for the floating counter panel, while it is open. */
  private fabDismiss: ((e: MouseEvent) => void) | null = null;

  /**
   * Set once the view is torn down. `mount` does real async work (reading a
   * file, rendering pages), so it can still be mid-flight when the user opens
   * another pattern. Every await after the first is a chance to notice that
   * this view is no longer on screen and stop touching detached DOM.
   */
  private destroyed = false;

  /** The pattern being read, so the app can re-render this view in a new layout. */
  /** Re-reads the side pane's project, after one was saved or finished. */
  refreshProject(): void {
    void this.projectPanel?.refresh();
    // A project started or finished from here: a pin goes on the board of one being knitted.
    if (!this.embedded) void this.loadLiveProjects();
  }

  /**
   * Puts a pin's picture on a project's board, below what is there, saying
   * which pattern and page it is from: the project whose page this is, or the
   * one being knitted from this pattern -- asked which, when there are several.
   */
  private async pinToBoard(pin: Pin, picture: HTMLCanvasElement): Promise<void> {
    let projectId = this.embedded?.projectId ?? null;
    if (!projectId) {
      if (!this.liveProjects.length) {
        return void (await say("No project uses this pattern, so there is no board to add it to. Start a project from it first.", "Add to board"));
      }
      projectId =
        this.liveProjects.length === 1
          ? this.liveProjects[0].id
          : await askChoice("Which project's board?", this.liveProjects.map((p) => ({ value: p.id, label: p.name })), { title: "Add to board" });
      if (!projectId) return;
    }
    try {
      const png = await new Promise<Blob | null>((r) => picture.toBlob(r, "image/png"));
      const prepared = png ? await prepareBoardImage(png) : null;
      if (!prepared) throw new Error("The pin picture could not be created.");
      const items = await api.listBoardItems(projectId).catch(() => []);
      const y = items.reduce((max, it) => Math.max(max, it.y + it.h), 0) + 40;
      const w = 420;
      const h = Math.max(40, Math.round((w * prepared.height) / prepared.width));
      const item = await api.addBoardItem(projectId, { kind: "pin", x: 40, y, w, h, data: { patternId: this.pattern.id, page: pin.page, title: pin.title || pin.quote || "" } });
      try {
        await api.setBoardImage(item.id, await blobBytes(prepared.blob));
      } catch (err) {
        // A pin with no picture is no use: taken off the board again.
        await api.deleteBoardItem(item.id).catch(() => {});
        throw err;
      }
    } catch (err) {
      return void (await say(err instanceof Error ? err.message : String(err), "Add to board"));
    }
    if (this.embedded?.boardChanged) this.embedded.boardChanged();
    else {
      const name = this.liveProjects.find((p) => p.id === projectId)?.name ?? "the project";
      showNotice(`Put on ${name}'s board.`);
    }
  }

  /** The pattern's projects on the needles, the newest started first: a pin's boards. */
  private liveProjects: Project[] = [];

  private async loadLiveProjects(): Promise<void> {
    const projects = await api.listProjects().catch(() => [] as Project[]);
    this.liveProjects = projects.filter((p) => p.patternId === this.pattern.id && isLive(p.status)).sort((a, b) => b.startedAt - a.startedAt);
  }

  get patternId(): string {
    return this.pattern.id;
  }

  constructor(screen: HTMLElement, pattern: Pattern, layout: Layout, embedded: EmbeddedReader | null = null) {
    this.screen = screen;
    this.pattern = pattern;
    this.embedded = embedded;
    // Embedded, there is no side pane to show.
    this.layout = embedded ? "focus" : layout;
  }

  async mount(): Promise<void> {
    this.renderChrome();

    const bytes = await api.readFile(this.pattern.id);
    if (this.destroyed) return;
    const data = toBytes(bytes);

    if (this.pattern.format === "epub") {
      this.doc = new EpubView(this.scroller);
    } else {
      const pdf = new PdfView(this.scroller);
      // A link out of the pattern opens in the browser, not in place of the app.
      pdf.onExternalLink = (url) =>
        void api.openLink(url).catch((e) => say(e instanceof Error ? e.message : String(e), "Link"));
      // Turned pages are known before the first paint, so a sideways chart
      // never shows sideways first. A pattern whose turns cannot be read still
      // opens, upright.
      const turns = await api.listPageRotations(this.pattern.id).catch(() => []);
      if (this.destroyed) return;
      for (const t of turns) pdf.rotations.set(t.page, normalRotation(t.rotation));
      this.doc = pdf;
    }
    // A chapter that changes height moves everything below it; a PDF page
    // repaints at a different pixel size on a zoom or a window resize. Either
    // way, marks are positioned against the page's current box and have to be
    // redrawn, and the zoom readout (a no-op for EPUB, which has none) has to
    // catch up to whatever the new scale actually is.
    this.doc.onReflow = () => {
      this.marks?.repaint();
      this.highlight?.layout();
      this.refreshLineHeight();
      this.refreshPageReadout();
      this.refreshZoomReadout();
      this.rememberZoom();
    };
    try {
      await this.doc.load(data);
    } catch (e) {
      if (!this.destroyed) this.showError(e);
      return;
    }
    if (this.destroyed) return;
    // As far zoomed as it was when last read, before its place is put back.
    const zoom = this.pattern.zoom ?? 1;
    if (Math.abs(zoom - 1) > 0.001) await this.doc.setZoomLevel?.(zoom);
    if (this.destroyed) return;
    // A page at a time, when it was last read so; only a PDF has pages to fit.
    if (!this.doc.setPageMode) this.root.querySelector<HTMLElement>('[data-act="page-mode"]')?.remove();
    this.bindSwipe();
    this.refreshZoomReadout();

    // The line goes with the counter, on a project's page: a pattern read on
    // its own, or beside another, is for reading and marking, not counting.
    if (this.embedded?.counter) {
      this.settings = await api.getHighlight(this.pattern.id);
      if (this.destroyed) return;
      this.highlight = new HighlightLine(this.settings);
      // On the pattern's pages: it scrolls with them, and keeps to its row
      // whatever the window, the pane's width or the zoom.
      this.highlight.attach(this.scroller, this.doc);
      this.highlight.onChange = (s) => {
        void api.saveHighlight(s);
        this.refreshLineHeight();
      };
      this.highlight.onConfigureRequest = () => this.openHighlightPanel();
      // Every row counted moves the line, whatever counted it: the counter's
      // buttons, its keys, or the row keys.
      this.embedded.counter.onRowsCounted = this.stepLine;
    }

    this.marks = new MarkLayer(this.scroller, this.pattern.id, this.doc);
    this.marks.onChange = () => this.refreshMarkTools();
    this.marks.attach();
    this.marks.setTool("none");
    await this.marks.refresh();
    if (this.destroyed) return;

    const doc = this.doc;
    const pane = this.root.querySelector<HTMLElement>(".doc-pane");
    if (pane) {
      this.contents = new ContentsPanel(pane, this.pattern.id, {
        outline: () => doc.outline(),
        currentPage: () => doc.currentPage(),
        goToPage: (page) => doc.goToPage(page),
      });
      this.contents.onToggle = (open) =>
        this.root.querySelector("[data-contents-tool]")?.classList.toggle("on", open);
      if (doc.searchTexts && doc.setSearch) {
        const searchTexts = doc.searchTexts.bind(doc);
        const setSearch = doc.setSearch.bind(doc);
        this.search = new SearchBar(pane, this.scroller, {
          searchTexts,
          setSearch,
          goToPage: (page) => doc.goToPage(page),
          currentPage: () => doc.currentPage(),
          pageElement: (page) => doc.pageElement(page),
        });
        this.search.onToggle = (open) =>
          this.root.querySelector("[data-search-tool]")?.classList.toggle("on", open);
        document.addEventListener("keydown", this.onFindKey, true);
        // The pattern's sizes, read from its text while it is read.
        void this.offerSizes(searchTexts);
      }
    }
    // An abbreviation in a PDF's text, explained when pointed at.
    if (this.pattern.format === "pdf") {
      this.abbrTips = new AbbrTips(this.scroller);
      void this.abbrTips.load().catch(() => {});
    }
    this.pins = new PinLayer(this.scroller, this.pattern.id, {
      pageElement: (page) => doc.pageElement(page),
      textLayerFor: (page) => doc.textLayerFor(page),
      format: this.pattern.format,
      renderRegion: doc.renderRegion?.bind(doc),
      rotationOf: doc.rotationOf?.bind(doc),
    });
    // A pin drag is started from the mark layer, so that only one tool can be
    // active: a press that begins a crop cannot also leave a note behind.
    this.marks.onPinSelect = (e, page, pageNumber) => this.pins?.beginSelection(e, page, pageNumber);
    this.pins.onChange = () => this.refreshPinTool();
    // A pin onto a project's board: the page's project, or the one counted for.
    this.pins.toBoard = (pin, picture) => this.pinToBoard(pin, picture);
    // One crop per press of the Pin button, as in Shelfmind.
    this.pins.onCropEnd = () => this.setMarkTool("none");
    this.pins.setTray(this.root.querySelector<HTMLElement>("[data-pin-chips]"));
    await this.pins.load();
    if (this.destroyed) return;
    this.refreshPinTool();

    if (this.embedded) {
      // The page's counter, already loaded.
      this.counter = this.embedded.counter ?? null;
    } else {
      await this.loadLiveProjects();
      if (this.destroyed) return;
      const projectHost = this.root.querySelector<HTMLElement>("[data-project-panel]");
      if (projectHost) {
        this.projectPanel = new ProjectPanel(projectHost, this.pattern.id);
        void this.projectPanel.refresh();
      }
    }

    this.bindKeys();
    this.bindPositionSaving();
    this.restorePosition();
    let pages = false;
    try {
      pages = localStorage.getItem(this.pagesKey()) === "1";
    } catch {
      // Scrolling, then.
    }
    if (pages) await this.setPageMode(true);
    if (this.destroyed) return;
    // The pattern that was open beside this one, when it was left so.
    if (!this.embedded) {
      let beside: string | null = null;
      try {
        beside = localStorage.getItem(this.besideKey());
      } catch {
        // Nothing beside, then.
      }
      if (beside) await this.openBeside(beside).catch(() => this.closeBeside());
      if (this.destroyed) return;
    }

    // The toolbar opens on Select, so the common case -- reading, and removing
    // a mark by clicking it -- needs no tool chosen, and a stray drag on the
    // page draws nothing.
    this.setMarkTool("none");

    const colour = this.root.querySelector<HTMLInputElement>("[data-mark-colour]");
    colour?.addEventListener("input", () => this.marks?.setColour(colour.value));
  }

  /** The side pane: the project, notes and tags. Not shown embedded. */
  private sidePaneHtml(sidebar: boolean): string {
    return `
        <aside class="side-pane" ${sidebar ? "" : "hidden"}>
          <div class="side-section" data-project-panel></div>
          <div class="side-section">
            <h3>Notes</h3>
            <textarea class="notes-area" placeholder="Notes about this pattern...">${escapeHtml(
              this.pattern.notes,
            )}</textarea>
            <p class="hint">Saved automatically.</p>
          </div>
          <div class="side-section">
            <h3>Tags</h3>
            <div class="tag-row">${this.pattern.tags
              .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
              .join("")}</div>
          </div>
        </aside>`;
  }

  private renderChrome(): void {
    const sidebar = this.layout === "split";
    this.root = document.createElement("div");
    const embedded = !!this.embedded;
    this.root.className = `reader ${sidebar ? "layout-split" : "layout-focus"}${embedded ? " embedded" : ""}${readerTheme() === "light" ? " light" : ""}`;
    this.root.innerHTML = `
      <header class="reader-bar">
        ${embedded ? "" : `<button class="ghost back" data-act="back">← Library</button>`}
        <div class="reader-title">
          <h2>${escapeHtml(this.pattern.title)}</h2>
          <p>
            ${this.pattern.designer ? escapeHtml(this.pattern.designer) + " · " : ""}
            ${this.pattern.status ? `<span class="pill">${statusLabel(this.pattern.status)}</span>` : ""}
            ${this.pattern.needleSize ? `<span class="pill needle">${escapeHtml(this.pattern.needleSize)}</span>` : ""}
            ${this.pattern.difficulty ? `<span class="pill">${escapeHtml(this.pattern.difficulty)}</span>` : ""}
          </p>
        </div>
        <div class="reader-tools">
          <div class="mark-tools" role="toolbar" aria-label="Marking">
            <button data-mark="none" class="ghost icon-btn" aria-label="Select" title="Select: click a mark to remove it, drag to move it">➤</button>
            <button data-mark="highlight" class="ghost icon-btn" aria-label="Highlight" title="Highlighter: drag over the page">🖊</button>
            <button data-mark="note" class="ghost icon-btn" aria-label="Note" title="Note: click to place">🅣</button>
            <button data-mark="draw" class="ghost icon-btn" aria-label="Draw" title="Draw: drag on the page">✏️</button>
            <button data-mark="text" class="ghost icon-btn" aria-label="Text" title="Text: click to place, then type">Aa</button>
            <button data-mark="erase" class="ghost icon-btn" aria-label="Eraser" title="Eraser: drag over a drawing to erase it">⌫</button>
            <input type="color" data-mark-colour title="Mark colour" value="${MARK_COLOURS[0].value}" />
            <button data-act="mark-undo" class="ghost icon-btn" aria-label="Undo" title="Undo the last mark made" data-mark-undo>↶</button>
            <button data-act="mark-clear" class="ghost icon-btn" aria-label="Clear all marks" title="Remove every highlight, note and drawing on this pattern" data-mark-clear>🗑</button>
          </div>
          <div class="nav-tools" role="toolbar" aria-label="Contents">
            <button data-act="bookmark-page" class="ghost icon-btn" aria-label="Bookmark this page" title="Bookmark this page (rename it later in Contents)">🔖</button>
            <button data-act="contents" class="ghost icon-btn" aria-label="Contents" title="Contents: outline and bookmarks" data-contents-tool>📑</button>
          </div>
          <div class="pin-tray" role="toolbar" aria-label="Pins">
            <span class="pin-chips" data-pin-chips></span>
            <button data-mark="pin" class="ghost icon-btn" aria-label="New pin" title="Pin: drag a box around part of the page to keep it on screen" data-pin-tool>📌</button>
          </div>
          ${
            this.pattern.format === "pdf"
              ? `<div class="zoom-tools" role="toolbar" aria-label="Zoom">
                  <button data-act="go-page" class="ghost page-readout" data-page-readout title="Current page: click to go to another">1 / 1</button>
                  <button data-act="search" class="ghost icon-btn" aria-label="Search" title="Search in this PDF (Ctrl+F)" data-search-tool>🔎</button>
                  <select class="size-pick" data-size-pick hidden aria-label="Size" title="Size being knitted: its numbers are marked in the pattern, the other sizes dimmed"></select>
                  <button data-act="zoom-out" class="ghost icon-btn" aria-label="Zoom out" title="Zoom out (Ctrl+-)">−</button>
                  <span class="zoom-pct" data-zoom-pct>100%</span>
                  <button data-act="zoom-in" class="ghost icon-btn" aria-label="Zoom in" title="Zoom in (Ctrl+=)">+</button>
                  <button data-act="zoom-fit" class="ghost icon-btn" aria-label="Fit width" title="Fit width (Ctrl+0)">⇔</button>
                  <button data-act="page-mode" class="ghost" title="One page at a time, fitted whole. ← and →, PageUp and PageDown, or a swipe turn the page.">Pages</button>
                  <button data-act="rotate" class="ghost icon-btn" aria-label="Rotate page"
                    title="Rotate the current page a quarter turn clockwise, e.g. for a sideways chart. Shift-click rotates it back.">⟳</button>
                </div>`
              : ""
          }
          <button data-act="describe" class="ghost icon-btn" hidden aria-label="Describe with the model"
            title="Describe this pattern with the model: designer, difficulty, needles, yarn and tags">${ROBOT}</button>
          <button data-act="theme" class="ghost icon-btn" aria-label="Light or dark reading" title="${readerTheme() === "light" ? "Dark reading" : "Light reading"}">${readerTheme() === "light" ? "☾" : "☀"}</button>
          ${embedded ? "" : `<button data-act="layout" class="ghost" title="Switch layout">
            ${sidebar ? "Focus view" : "Split view"}
          </button>`}
          ${this.embedded?.counter ? `<button data-act="highlight-cfg" class="ghost" title="Highlight line settings">Line</button>` : ""}
          ${embedded ? "" : `<button data-act="beside" class="ghost" title="Open another pattern alongside: a chart, a size table, a second pattern">Beside…</button>`}
          ${this.embedded?.beside ? `<button data-act="close-beside" class="ghost icon-btn" aria-label="Close" title="Close the second pattern">✕</button>` : ""}
          <button data-act="save-pages" class="ghost" title="Save some of its ${this.pattern.format === "epub" ? "chapters" : "pages"} as a PDF">Save pages…</button>
          ${embedded ? "" : `<button data-act="cheatsheet" class="ghost" title="Save ${this.pattern.format === "epub" ? "this chapter" : "this page or pages"} to Cheatsheets">Cheatsheet…</button>`}
          <button data-act="open-external" class="ghost" title="Open the file in the ${this.pattern.format === "epub" ? "EPUB" : "PDF"} app, e.g. to print or fill in a form">Open ↗</button>
          ${embedded ? "" : `<button data-act="edit" class="ghost" title="Edit details">Details</button>`}
        </div>
      </header>
      <div class="reader-body">
        <div class="doc-pane">
          <div class="doc-scroller" tabindex="0"></div>
          <button class="page-turn prev" data-act="page-prev" aria-label="Previous page" title="Previous page (←)">‹</button>
          <button class="page-turn next" data-act="page-next" aria-label="Next page" title="Next page (→)">›</button>
        </div>
        ${embedded ? "" : `<div class="beside-pane" hidden></div>`}
        ${embedded ? "" : this.sidePaneHtml(sidebar)}
      </div>
      <div class="highlight-panel" hidden></div>
    `;

    this.scroller = this.root.querySelector(".doc-scroller")!;

    this.root.addEventListener("click", (e) => {
      // A click in the pattern open beside this one is that reader's own.
      if (closestEl(e.target, ".reader") !== this.root) return;
      // Marking tools first: they sit in the reader bar, which is also where
      // the other buttons are, and a tool button carries no data-act.
      const tool = closestEl(e.target, "[data-mark]");
      if (tool) {
        const kind = tool.dataset.mark as MarkTool;
        // Pressing Pin again while it is armed cancels it, as in Shelfmind.
        this.setMarkTool(kind === "pin" && this.marks?.currentTool === "pin" ? "none" : kind);
        return;
      }
      const btn = closestEl(e.target, "button[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "back") this.root.dispatchEvent(new CustomEvent("navigate-back", { bubbles: true }));
      if (act === "layout") {
        this.root.dispatchEvent(
          new CustomEvent("change-layout", { bubbles: true, detail: sidebar ? "focus" : "split" }),
        );
      }
      if (act === "highlight-cfg") this.openHighlightPanel();
      if (act === "save-pages") void this.savePages();
      if (act === "cheatsheet") void this.keepAsCheatsheet();      if (act === "edit") {
        this.root.dispatchEvent(
          new CustomEvent("edit-pattern", { bubbles: true, detail: this.pattern }),
        );
      }
      if (act === "describe") void this.describeWithModel(btn as HTMLButtonElement);
      if (act === "cover-file") void this.chooseCover();
      if (act === "cover-reset") void this.resetCover();
      if (act === "mark-undo") void this.marks?.undoLast().then(() => this.refreshMarkTools());
      if (act === "mark-clear") void this.marks?.clearAll().then(() => this.refreshMarkTools());
      if (act === "contents") this.contents?.toggle();
      if (act === "search") this.search?.toggle();
      if (act === "bookmark-page") void this.bookmarkPage(btn as HTMLButtonElement);
      if (act === "zoom-in") this.doc?.zoomIn?.();
      if (act === "go-page") void this.askGoToPage();
      if (act === "zoom-out") this.doc?.zoomOut?.();
      if (act === "zoom-fit") this.doc?.zoomToFit?.();
      if (act === "page-mode") void this.setPageMode(!this.doc?.isPageMode?.());
      if (act === "beside") void this.chooseBeside();
      if (act === "open-external") {
        void api.openPatternFile(this.pattern.id).catch((err) => say(err instanceof Error ? err.message : String(err), "Open"));
      }
      if (act === "close-beside") this.embedded?.beside?.close();
      if (act === "theme") {
        const light = !this.root.classList.contains("light");
        setReaderTheme(light ? "light" : "dark");
        this.root.classList.toggle("light", light);
        btn.textContent = light ? "☾" : "☀";
        btn.title = light ? "Dark reading" : "Light reading";
      }
      if (act === "page-prev") this.doc?.turnPage?.(-1);
      if (act === "page-next") this.doc?.turnPage?.(1);
      if (act === "rotate") void this.rotatePageInView(e.shiftKey ? -90 : 90);
    });

    // The side pane is always in the DOM, so the notes keep their state; the
    // focus layout just hides it. Show it on demand via the Notes button.
    const sidePane = this.root.querySelector(".side-pane") as HTMLElement;
    if (!sidebar && sidePane) {
      const fab = document.createElement("button");
      fab.className = "counter-fab";
      fab.textContent = "Notes";
      fab.title = "Show project and notes";
      fab.addEventListener("click", () => {
        sidePane.hidden = false;
        sidePane.classList.add("peek");
        fab.remove();
        // Click outside the floating panel to put it away again. Registered
        // on the next tick so the click that opened the panel does not
        // immediately close it.
        const dismiss = (e: MouseEvent) => {
          if (sidePane.contains(e.target as Node)) return;
          sidePane.hidden = true;
          sidePane.classList.remove("peek");
          document.removeEventListener("click", dismiss);
          this.fabDismiss = null;
        };
        this.fabDismiss = dismiss;
        setTimeout(() => document.addEventListener("click", dismiss), 0);
      });
      this.root.querySelector(".reader-body")?.appendChild(fab);
    }

    const notes = this.root.querySelector(".notes-area") as HTMLTextAreaElement | null;
    notes?.addEventListener("input", () => {
      this.pattern.notes = notes.value;
      clearTimeout(this.notesTimer ?? undefined);
      this.notesTimer = window.setTimeout(() => {
        this.notesTimer = null;
        void api.updatePattern(this.pattern);
      }, 600);
    });

    // Attached last, so everything above is in place before the element goes
    // on screen and can receive a click.
    this.screen.appendChild(this.root);

    // The robot is there only when describing with a model is switched on.
    void api.getAiSettings().then((ai) => {
      const robot = this.root.querySelector<HTMLElement>('[data-act="describe"]');
      if (robot) robot.hidden = !ai.enabled;
    }).catch(() => {});
  }

  /**
   * Asks the configured model to describe this one pattern, and shows what it
   * found before anything is written.
   *
   * Unlike a library-wide scan, a single pattern is always shown first: the
   * user is looking at the pattern, so they can judge a needle size or a tag
   * immediately and correct it there and then.
   */
  private async describeWithModel(button: HTMLButtonElement): Promise<void> {
    const settings: AiSettingsView = await api.getAiSettings();
    if (!settings.baseUrl.trim()) {
      this.root.dispatchEvent(
        new CustomEvent("open-ai-settings", { bubbles: true, detail: settings }),
      );
      return;
    }

    if (!settings.enabled) return;
    button.disabled = true;
    button.classList.add("busy");
    button.title = "Reading…";
    try {
      const result: SuggestionResult = await scanOne(this.pattern, settings);
      if (result.settingsChanged) {
        await say("The model settings were changed while this pattern was being read, so nothing was sent. Describe it again to use the new settings.", "Describe");
        return;
      }
      if (result.failed) {
        await say(`The model could not read this pattern.\n\n${result.error}`, "Describe");
        return;
      }
      if (!result.changedFields.length) {
        await say("Nothing new found: every field the model reads is already filled in.", "Describe");
        return;
      }
      this.showSuggestion(result);
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Describe");
    } finally {
      button.disabled = false;
      button.classList.remove("busy");
      button.title = "Describe this pattern with the model: designer, difficulty, needles, yarn and tags";
    }
  }

  /** A small panel showing the model's proposal, with the choice to keep it. */
  private showSuggestion(result: SuggestionResult): void {
    this.root.querySelector(".suggest-panel")?.remove();
    const rows = result.changedFields
      .map((field) => {
        const before = fieldValue(result.before, field);
        const after = fieldValue(result.after, field);
        return `
          <tr>
            <th>${escapeHtml(field)}</th>
            <td class="was">${escapeHtml(before) || "<em>empty</em>"}</td>
            <td class="now">${escapeHtml(after) || "<em>empty</em>"}</td>
          </tr>`;
      })
      .join("");

    const panel = document.createElement("div");
    panel.className = "suggest-panel";
    panel.innerHTML = `
      <div class="panel-head">
        <h3>What the model found</h3>
        <button class="ghost" data-act="suggest-close">×</button>
      </div>
      <table class="suggest-table">
        <thead><tr><th>Field</th><th>Now</th><th>Proposed</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${
        result.applied
          ? `<p class="hint">Already saved. It can be undone from the library card.</p>`
          : ""
      }
      <div class="modal-actions">
        <button class="ghost" data-act="suggest-close">Close</button>
        ${
          result.applied
            ? ""
            : `<button class="primary" data-act="suggest-apply">Use these</button>`
        }
      </div>
    `;
    this.root.appendChild(panel);

    panel.addEventListener("click", async (e) => {
      const btn = closestEl(e.target, "button[data-act]");
      if (!btn) return;
      if (btn.dataset.act === "suggest-close") {
        panel.remove();
      }
      if (btn.dataset.act === "suggest-apply") {
        const updated = await api.applySuggestion(result.patternId, result.after);
        this.pattern = updated;
        // Repaint the header so the new details show at once.
        const title = this.root.querySelector(".reader-title h2");
        if (title) title.textContent = updated.title;
        const sub = this.root.querySelector(".reader-title p");
        if (sub) sub.innerHTML = this.subtitleHtml(updated);
        panel.remove();
        this.root.dispatchEvent(
          new CustomEvent("pattern-updated", { bubbles: true, detail: updated }),
        );
      }
    });
  }

  private subtitleHtml(pattern: Pattern): string {
    const parts: string[] = [];
    if (pattern.designer) parts.push(escapeHtml(pattern.designer));
    if (pattern.status) parts.push(`<span class="pill">${statusLabel(pattern.status)}</span>`);
    if (pattern.needleSize) parts.push(`<span class="pill needle">${escapeHtml(pattern.needleSize)}</span>`);
    if (pattern.difficulty) parts.push(`<span class="pill">${escapeHtml(pattern.difficulty)}</span>`);
    return parts.join(" · ");
  }

  // ---------- covers ----------

  private async chooseCover(): Promise<void> {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const blob = await prepareChosenImage(file);
      if (!blob) {
        await say("This file is not a readable picture.", "Cover");
        return;
      }
      try {
        await saveCover(this.pattern.id, blob);
      } catch (err) {
        return void (await say(err instanceof Error ? err.message : String(err), "Cover"));
      }
      forgetCover(this.pattern.id);
      this.root.dispatchEvent(
        new CustomEvent("pattern-updated", { bubbles: true, detail: this.pattern }),
      );
    });
    input.click();
  }

  private async resetCover(): Promise<void> {
    try {
      const bytes = await api.readFile(this.pattern.id);
      const found = await extractFromDocument(this.pattern, toBytes(bytes));
      if (!found) {
        await say("No cover image was found in that file.", "Cover");
        return;
      }
      await saveCover(this.pattern.id, found.blob);
      forgetCover(this.pattern.id);
      this.root.dispatchEvent(
        new CustomEvent("pattern-updated", { bubbles: true, detail: this.pattern }),
      );
    } catch {
      await say("Could not read that file.", "Cover");
    }
  }

  /**
   * The highlight settings panel. Every control writes straight through to
   * the database, so the configuration is remembered per pattern.
   */
  /** Goes to a page (an EPUB: a chapter), as a cheatsheet opens its book. */
  goTo(page: number): void {
    this.doc?.goToPage(Math.max(1, Math.min(page, this.doc.pageCount || page)));
  }

  /**
   * Keeps the page in view (and any after it, asked), or an EPUB's chapter,
   * in Cheatsheets. A chapter is kept as a copy: a reflowing book has no
   * pages to point at.
   */
  private async keepAsCheatsheet(): Promise<void> {
    const doc = this.doc;
    if (!doc) return;
    const page = doc.currentPage();
    try {
      let kept;
      if (doc instanceof EpubView) {
        const titles = (await doc.outline()).map((o) => o.title);
        const answer = await askForm(
          [
            { label: "Chapter", value: String(page), type: "number" },
            { label: "Name", placeholder: `Optional: “${this.pattern.title}, chapter ${page}”` },
          ],
          { title: "Save as cheatsheet", okLabel: "Save" },
        );
        if (!answer) return;
        const n = Math.max(1, Math.min(doc.pageCount, Math.round(Number(answer.Chapter) || page)));
        kept = await api.addCheatsheet({ kind: "chapter", patternId: this.pattern.id, pageFrom: n, pageTo: n, title: answer.Name.trim() || (titles[n - 1] ? `${this.pattern.title}: ${titles[n - 1]}` : ""), html: doc.chapterHtml(n) });
      } else {
        const what = await askWholeOrPart();
        if (what === "part") return this.armSheetCrop();
        if (what !== "pages") return;
        const pages = await askPages(this.pattern.title, page, page);
        if (!pages) return;
        kept = await api.addCheatsheet({ kind: "pages", patternId: this.pattern.id, pageFrom: pages.from, pageTo: Math.min(pages.to, doc.pageCount || pages.to), title: pages.title });
      }
      this.keptAsCheatsheet(kept.id);
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Cheatsheet");
    }
  }

  /** The tab opens on it, the next time it is shown; a notice offers it now. */
  private keptAsCheatsheet(id: string): void {
    keepOpen(id);
    showNotice("Saved to Cheatsheets.", { label: "Open", run: () => void this.root.dispatchEvent(new CustomEvent("show-cheatsheets", { bubbles: true })) });
  }

  /**
   * A box drawn round part of a page, as a pin is, kept as a cheatsheet: the
   * Pin tool armed for one crop, which comes here instead of making a pin.
   */
  private armSheetCrop(): void {
    const pins = this.pins;
    if (!pins) return;
    pins.cropForSheet = (page, rect) => void this.keepPart(page, rect);
    this.setMarkTool("pin");
  }

  private async keepPart(page: number, rect: { x: number; y: number; w: number; h: number }): Promise<void> {
    const answer = await askForm([{ label: "Name", placeholder: `Optional: “${this.pattern.title}, part of p. ${page}”` }], { title: "Save as cheatsheet", okLabel: "Save" });
    if (!answer) return;
    try {
      const kept = await api.addCheatsheet({ kind: "pages", patternId: this.pattern.id, pageFrom: page, pageTo: page, region: rect, title: answer.Name.trim() });
      this.keptAsCheatsheet(kept.id);
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Cheatsheet");
    }
  }

  /** Some of the pattern's pages, or an EPUB's chapters, saved as a PDF. */
  private async savePages(): Promise<void> {
    const doc = this.doc;
    if (!doc) return;
    const epub = doc instanceof EpubView ? doc : null;
    await savePagesDialog(this.pattern, {
      pageCount: doc.pageCount,
      currentPage: () => doc.currentPage(),
      chapterTitles: epub ? async () => (await epub.outline()).map((o) => o.title) : undefined,
      chapterHtml: epub ? (n) => epub.chapterHtml(n) : undefined,
    });
  }

  private openHighlightPanel(): void {
    const panel = this.root.querySelector(".highlight-panel") as HTMLElement;
    const s = this.highlight?.current;
    if (!s) return;

    const wasHidden = panel.hasAttribute("hidden");
    panel.innerHTML = `
      <div class="panel-head">
        <h3>Highlight line</h3>
        <button class="ghost" data-act="close-panel">×</button>
      </div>
      <label class="row">
        <span>Show line</span>
        <input type="checkbox" data-f="enabled" ${s.enabled ? "checked" : ""} />
      </label>
      <div class="row" title="Sized to one row of the chart, the line moves a row with each count">
        <span>Height, in pixels</span>
        <span class="line-height">
          <input type="range" data-line-height="range" min="3" max="${LINE_HEIGHT_SLIDER_MAX}" step="0.5" aria-label="Height of the line" />
          <input type="number" class="px-field" data-line-height="number" min="3" step="0.1" aria-label="Height of the line in pixels" />
        </span>
      </div>
      <div class="row panel-buttons">
        <button class="ghost" data-act="line-full" title="Stretch across the full page width">Full width of the page</button>
        <button class="ghost" data-act="line-show" title="Scroll to the line">Show the line</button>
      </div>
      <label class="row">
        <span>Colour</span>
        <input type="color" data-f="color" value="${s.color}" />
      </label>
      <label class="row">
        <span>Opacity <em>${Math.round(s.opacity * 100)}%</em></span>
        <input type="range" data-f="opacity" min="0.1" max="1" step="0.05" value="${s.opacity}" />
      </label>
      <label class="row" title="Charts are read from the bottom up: counting a row moves the line up">
        <span>Rows go up the page (a chart)</span>
        <input type="checkbox" data-f="readsUp" ${s.readsUp ? "checked" : ""} />
      </label>
      <label class="row">
        <span>Smooth movement</span>
        <input type="checkbox" data-f="animate" ${s.animate ? "checked" : ""} />
      </label>
      <label class="row">
        <span>Animation speed <em>${s.animationMs}ms</em></span>
        <input type="range" data-f="animationMs" min="80" max="800" step="20" value="${s.animationMs}" />
      </label>
      <p class="hint">
        The line scrolls with the pattern and stays on its row. Drag
        <b>●</b> to move it, <b>↕</b> to change its height and <b>◢</b> to
        change its width too; sized to one chart row, each count moves it one
        row. <kbd>Shift</kbd> with the count key
        counts without moving it; <kbd>Alt</kbd> moves it without counting.
        Double-click <b>●</b> to reopen this panel.
      </p>
    `;

    if (wasHidden) panel.removeAttribute("hidden");

    panel.querySelector('[data-act="close-panel"]')?.addEventListener("click", () => {
      panel.setAttribute("hidden", "");
    });
    panel.querySelector('[data-act="line-full"]')?.addEventListener("click", () => {
      const line = this.highlight!;
      if (!line.placed) line.placeIfNew();
      line.fullWidth();
      line.flush();
    });
    panel.querySelector('[data-act="line-show"]')?.addEventListener("click", () => {
      const line = this.highlight!;
      if (line.placeIfNew()) line.flush();
      line.show(true);
    });

    // The height as it is on screen now: the slider to find it, the number to
    // hit it exactly, as a pixel off a row is a row off a dozen rows on.
    panel.querySelectorAll<HTMLInputElement>("[data-line-height]").forEach((input) => {
      const set = () => {
        const line = this.highlight!;
        const px = Number.parseFloat(input.value);
        if (!Number.isFinite(px)) return;
        line.placeIfNew();
        line.setHeightPx(px);
        this.refreshLineHeight(input);
      };
      input.addEventListener("input", set);
      input.addEventListener("change", () => {
        set();
        this.highlight!.flush();
      });
    });
    this.refreshLineHeight();

    panel.querySelectorAll<HTMLInputElement>("[data-f]").forEach((input) => {
      const field = (input.dataset.f ?? "") as keyof HighlightSettings;
      // Shown as it changes (a slider as it is dragged), kept once it is set:
      // a drag is one save, not one for every step of it.
      const handler = (e: Event) => {
        const line = this.highlight!;
        const current = line.current;
        let value: unknown;
        if (input.type === "checkbox") value = input.checked;
        else if (input.type === "range") value = Number.parseFloat(input.value);
        else value = input.value;
        // The field comes from a fixed list of input data-f attributes.
        (current as unknown as Record<string, unknown>)[field] = value;
        line.update(current);
        // Shown for the first time, it is given a place on the page in view.
        if (field === "enabled" && value && line.placeIfNew()) line.show();
        if (e.type === "change") void api.saveHighlight(line.current);
        this.updatePanelReadout(panel, line.current);
      };
      input.addEventListener("input", handler);
      input.addEventListener("change", handler);
    });
  }

  /** The line's height in its settings, as it is now: all but the field being typed in. */
  private refreshLineHeight(typing?: HTMLInputElement): void {
    const line = this.highlight;
    const fields = this.root.querySelectorAll<HTMLInputElement>(".highlight-panel [data-line-height]");
    if (!line?.placed || !line.heightPx) return;
    for (const field of fields) {
      if (field !== typing) field.value = String(Math.round(line.heightPx * 10) / 10);
    }
  }

  private updatePanelReadout(panel: HTMLElement, s: HighlightSettings): void {
    const set = (label: string, text: string) => {
      const row = [...panel.querySelectorAll(".row")].find((r) =>
        r.querySelector("span")?.textContent?.startsWith(label),
      );
      const em = row?.querySelector("em");
      if (em) em.textContent = text;
    };
    set("Opacity", `${Math.round(s.opacity * 100)}%`);
    set("Animation speed", `${s.animationMs}ms`);
  }

  /**
   * Steps the line by rows counted: on to the next row, down the page for
   * text and up it for a chart. A line switched off is not moved: it would
   * step out of sight and scroll the page for no visible reason.
   */
  private stepLine = (rows: number): void => {
    const line = this.highlight;
    if (!line || !line.enabled || this.destroyed || !rows) return;
    this.lineTouched = true;
    if (line.placeIfNew()) line.flush();
    // On its page, so it moves whether the pattern is shown or put away.
    const way = (Math.sign(rows) * (line.current.readsUp ? -1 : 1)) as 1 | -1;
    const n = Math.min(Math.abs(rows), 100);
    for (let i = 0; i < n; i++) line.stepRow(way, n === 1);
    line.flush();
  };

  /**
   * The synchronised row keys.
   *
   * The count keys (`J` and `K` unless the reader chose others) step the highlight line down or up by exactly one band and
   * count the row at the same time, which is the whole point: with the line's
   * thickness set to the on-screen height of one schematic row, each press
   * lands on the next chart row and the counter follows without a second key.
   *
   * The two modifiers separate the halves for the cases where only one should
   * move. `Shift` counts without moving, for correcting a miscount when the
   * line is already where it should be; `Alt` moves without counting, for
   * re-aligning the line after dragging it somewhere free.
   *
   * Counting up moves the line on to the next row: down the page for written
   * instructions, and up it for a chart, which is read from the bottom row up
   * (the line's "Rows go up the page" setting, kept per pattern).
   * Every counter that is switched on moves with it; the counter's own buttons
   * are for nudging one without counting a project row.
   *
   * Returns true when the key was handled.
   */
  private handleRowKey(e: KeyboardEvent): boolean {
    // The keys are the reader's own choice now (J and K unless changed), and
    // matched by physical key, so Shift and Alt do not change which key it is.
    const keys = this.counter?.countKeys ?? { up: "KeyJ", down: "KeyK" };
    if (e.code !== keys.up && e.code !== keys.down) return false;
    if (e.ctrlKey || e.metaKey) return false;
    // Typing in the counter's own inputs must not be intercepted.
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      return false;
    }
    const line = this.highlight;
    if (!line) return false;

    e.preventDefault();
    const direction: 1 | -1 = e.code === keys.up ? 1 : -1;

    if (e.altKey) {
      // The line alone, for re-aligning it.
      this.stepLine(direction);
    } else {
      // The counter owns the arithmetic: one action moves the project total
      // and every enabled counter, so the numbers cannot drift apart. It
      // steps the line too, as every count does, unless Shift says not to.
      void this.counter?.countRows(direction, !e.shiftKey);
    }
    return true;
  }


  /**
   * The Size picker: shown when the pattern's text gives its sizes, named
   * ("XS (S, M, L)") or by their place; the size chosen is the pattern's,
   * marked in its text as it is read.
   */
  private async offerSizes(texts: () => Promise<string[]>): Promise<void> {
    const pick = this.root.querySelector<HTMLSelectElement>("[data-size-pick]");
    if (!pick) return;
    const found = sizesOf(await texts().catch(() => [] as string[]));
    if (this.destroyed || found.count < 2) return;
    const chosen = this.pattern.sizeIndex != null && this.pattern.sizeIndex < found.count ? this.pattern.sizeIndex : null;
    pick.innerHTML = [
      `<option value="">Size: all</option>`,
      ...Array.from({ length: found.count }, (_, i) => `<option value="${i}" ${i === chosen ? "selected" : ""}>Size: ${escapeHtml(sizeLabel(i, found.names))}</option>`),
    ].join("");
    pick.hidden = false;
    this.doc?.setSizes?.(found.count, chosen);
    pick.addEventListener("change", () => {
      const index = pick.value === "" ? null : Number(pick.value);
      this.doc?.setSizes?.(found.count, index);
      this.pattern = { ...this.pattern, sizeIndex: index };
      void api.setPatternSize(this.pattern.id, index).catch((err) => say(err instanceof Error ? err.message : String(err), "Size"));
    });
  }

  /** Switches the marking tool, and paints the toolbar to show which is on. */
  private setMarkTool(tool: MarkTool): void {
    if (!this.marks) return;
    // A tool that cannot work right now is not chosen: pressing Pin on an
    // EPUB, or on a pattern already holding five, falls back to Select rather
    // than arming a drag that would refuse at the end of it.
    // A box for a cheatsheet is not a pin: the pins' limit is nothing to it.
    if (tool !== "pin" && this.pins) this.pins.cropForSheet = null;
    if (tool === "pin" && !this.pins?.cropForSheet) {
      const room = this.pins?.availability();
      if (room && !room.ok) {
        void say(room.reason, "Pin");
        tool = "none";
      }
    }
    this.marks.setTool(tool);
    this.root.querySelectorAll<HTMLElement>("[data-mark]").forEach((button) => {
      const on = button.dataset.mark === tool;
      button.classList.toggle("on", on);
      button.setAttribute("aria-pressed", String(on));
    });
    // Says what to do while Pin is armed, since dragging over the page means
    // something different then.
    let hint = this.root.querySelector<HTMLElement>(".pin-hint");
    if (tool === "pin") {
      if (!hint) {
        hint = document.createElement("div");
        hint.className = "pin-hint";
        this.root.querySelector(".doc-pane")?.appendChild(hint);
      }
      hint.textContent = this.pins?.cropForSheet ? "Drag a box around the part to keep as a cheatsheet" : "Drag a box around the area to pin";
    } else {
      hint?.remove();
    }
  }

  /**
   * Greys the Pin button out when pinning is not possible.
   *
   * The reason is kept in the tooltip, because a button that is simply
   * disabled tells you nothing about why.
   */
  private refreshPinTool(): void {
    const button = this.root.querySelector<HTMLButtonElement>("[data-pin-tool]");
    if (!button) return;
    const room = this.pins?.availability() ?? { ok: false, reason: "Still loading." };
    button.disabled = !room.ok;
    button.title = room.ok
      ? "Pin: drag a box around part of the page to keep it on screen"
      : room.reason;
  }

  /**
   * Ctrl/Cmd+F opens the PDF search, as in Shelfmind and every other reader,
   * and Escape closes it while it is open -- wherever the focus is.
   *
   * Listened for on the document in the capture phase, ahead of the app's own
   * Escape (which leaves the reader). Without that, pressing Escape after
   * clicking ▲ or ▼ -- which moves the focus off the search field -- closed
   * the pattern instead of the search. An open dialog still gets its Escape
   * first.
   */
  private onFindKey = (e: KeyboardEvent): void => {
    if (!this.search || dialogOpen() || isCapturing()) return;
    if (e.key === "Escape" && this.search.isOpen) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.search.close();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      void this.search.open();
    }
  };

  /**
   * Bookmarks the page on screen in one click, as Shelfmind's 🔖 does. The
   * button lights briefly so a click with the panel closed is not a mystery.
   */
  private async bookmarkPage(button: HTMLButtonElement): Promise<void> {
    if (!this.contents) return;
    try {
      await this.contents.bookmarkCurrentPage();
    } catch (e) {
      await say(e instanceof Error ? e.message : String(e), "Bookmark");
      return;
    }
    button.classList.add("on");
    button.title = `Page ${this.doc?.currentPage() ?? ""} bookmarked (rename it in Contents)`;
    setTimeout(() => {
      button.classList.remove("on");
      button.title = "Bookmark this page (rename it later in Contents)";
    }, 1200);
  }

  /**
   * Turns the page taking up most of the pane, and remembers it for next time.
   *
   * The page in view rather than the one at the top: with the end of one page
   * and most of the next on screen, the one being read is the second.
   */
  private async rotatePageInView(by: 90 | -90): Promise<void> {
    const pdf = this.doc instanceof PdfView ? this.doc : null;
    if (!pdf) return;
    const n = pdf.pageInView();
    let next: number;
    try {
      next = await api.setPageRotation(this.pattern.id, n, pdf.rotationOf(n) + by);
    } catch (e) {
      await say(e instanceof Error ? e.message : String(e), "Rotate page");
      return;
    }
    await pdf.rotate(n, next);
    // Pins of this page are painted the way it now shows.
    this.pins?.redraw();
  }

  /** Updates the zoom percentage readout, and disables Zoom out at the floor. */
  private zoomTimer: number | null = null;

  /** Keeps the zoom a moment after it settles, for the next time the pattern is opened. */
  private rememberZoom(): void {
    // A page fitted whole is page mode's, not the zoom the pattern is read at.
    if (this.doc?.isPageMode?.()) return;
    const zoom = this.doc?.zoomLevel?.();
    if (zoom === undefined || Math.abs(zoom - (this.pattern.zoom ?? 1)) < 0.001) return;
    if (this.zoomTimer !== null) window.clearTimeout(this.zoomTimer);
    this.zoomSave = () => {
      this.zoomTimer = null;
      this.zoomSave = null;
      this.pattern.zoom = zoom;
      void api.saveZoom(this.pattern.id, zoom).catch(() => {});
    };
    this.zoomTimer = window.setTimeout(this.zoomSave, 400);
  }

  /** The zoom waiting to be kept, kept at once when the pattern is left. */
  private zoomSave: (() => void) | null = null;

  /** Watches the pane for being minimised and shown again; let go when the view goes. */
  private paneWatch: ResizeObserver | null = null;

  /** Another pattern open beside this one, to read the two together. */
  private beside: ReaderView | null = null;

  private besideKey(): string {
    return `beside:${this.pattern.id}`;
  }

  /** Asks which pattern, from the library, and opens it beside this one. */
  private async chooseBeside(): Promise<void> {
    const patterns = await api.listPatterns({}).catch(() => [] as Pattern[]);
    const choices = patterns
      .filter((p) => p.id !== this.pattern.id)
      .map((p) => ({ value: p.id, label: p.designer ? `${p.title} — ${p.designer}` : p.title }))
      .sort((a, b) => a.label.localeCompare(b.label));
    if (!choices.length) return void (await say("No other pattern in the library to open alongside.", "Beside"));
    const id = await askChoice("Which pattern to open alongside?", choices, { title: "Open beside" });
    if (!id) return;
    try {
      await this.openBeside(id);
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Beside");
    }
  }

  private async openBeside(id: string): Promise<void> {
    const host = this.root.querySelector<HTMLElement>(".beside-pane");
    if (!host) return;
    const pattern = await api.getPattern(id);
    if (pattern.removedAt) throw new Error("That pattern is in the Bin.");
    this.beside?.destroy();
    host.innerHTML = "";
    host.hidden = false;
    this.root.classList.add("with-beside");
    try {
      localStorage.setItem(this.besideKey(), id);
    } catch {
      // Beside for this reading only.
    }
    // Both PDFs fit their pages to the width they now have.
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    this.beside = new ReaderView(host, pattern, "focus", { beside: { close: () => this.closeBeside() } });
    await this.beside.mount();
    // Laid out before its column had its width: fitted again, now that it has.
    window.dispatchEvent(new Event("resize"));
  }

  private closeBeside(): void {
    this.beside?.destroy();
    this.beside = null;
    const host = this.root.querySelector<HTMLElement>(".beside-pane");
    if (host) {
      host.innerHTML = "";
      host.hidden = true;
    }
    this.root.classList.remove("with-beside");
    try {
      localStorage.removeItem(this.besideKey());
    } catch {
      // Nothing kept.
    }
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  }

  private pagesKey(): string {
    return `pages:${this.pattern.id}`;
  }

  /** One page at a time, or the pages in a scroll; remembered for the pattern. */
  private async setPageMode(on: boolean): Promise<void> {
    if (!this.doc?.setPageMode) return;
    await this.doc.setPageMode(on);
    this.root.querySelector('[data-act="page-mode"]')?.classList.toggle("on", on);
    this.root.querySelector(".doc-pane")?.classList.toggle("page-mode", on);
    try {
      if (on) localStorage.setItem(this.pagesKey(), "1");
      else localStorage.removeItem(this.pagesKey());
    } catch {
      // Remembered for this reading only.
    }
    this.refreshZoomReadout();
    this.scroller.focus();
  }

  /** A swipe sideways turns the page: a trackpad's two fingers, or a finger on a screen. */
  private bindSwipe(): void {
    let sideways = 0;
    let resting = 0;
    this.scroller.addEventListener(
      "wheel",
      (e) => {
        if (!this.doc?.isPageMode?.() || e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
        e.preventDefault();
        if (Date.now() < resting) return;
        sideways += e.deltaX;
        if (Math.abs(sideways) > 60) {
          this.doc.turnPage?.(sideways > 0 ? 1 : -1);
          sideways = 0;
          resting = Date.now() + 450;
        }
      },
      { passive: false },
    );
    let from: { x: number; y: number } | null = null;
    this.scroller.addEventListener("pointerdown", (e) => {
      from = e.pointerType === "touch" && this.doc?.isPageMode?.() ? { x: e.clientX, y: e.clientY } : null;
    });
    this.scroller.addEventListener("pointerup", (e) => {
      if (!from) return;
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      from = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) this.doc?.turnPage?.(dx < 0 ? 1 : -1);
    });
  }

  /** "15 / 19": the page taking up most of the pane, of all of them. */
  private refreshPageReadout = (): void => {
    const pdf = this.doc instanceof PdfView ? this.doc : null;
    const el = this.root.querySelector<HTMLElement>("[data-page-readout]");
    if (!pdf || !el || !pdf.pageCount) return;
    el.textContent = `${pdf.pageInView()} / ${pdf.pageCount}`;
  };

  private async askGoToPage(): Promise<void> {
    const pdf = this.doc instanceof PdfView ? this.doc : null;
    if (!pdf) return;
    const answer = await askText(`Page number (1 to ${pdf.pageCount})`, { title: "Go to page", okLabel: "Go", value: String(pdf.pageInView()) });
    if (answer === null) return;
    const n = Math.round(Number(answer.trim()));
    if (!Number.isFinite(n) || n < 1 || n > pdf.pageCount) return void (await say(`Pages go from 1 to ${pdf.pageCount}.`, "Go to page"));
    pdf.goToPage(n);
    this.refreshPageReadout();
  }

  private refreshZoomReadout(): void {
    const pct = this.doc?.zoomPercent?.();
    if (pct === undefined) return;
    const readout = this.root.querySelector<HTMLElement>("[data-zoom-pct]");
    if (readout) readout.textContent = `${pct}%`;
  }

  /** Greys Undo and Clear out when there is nothing on the pattern to act on. */
  private refreshMarkTools(): void {
    const has = this.marks?.hasMarks ?? false;
    const undo = this.root.querySelector<HTMLButtonElement>("[data-mark-undo]");
    if (undo) undo.disabled = !has;
    const clear = this.root.querySelector<HTMLButtonElement>("[data-mark-clear]");
    if (clear) clear.disabled = !has;
  }

  /** Ctrl/Cmd + =, -, or 0. Returns true when one matched and was handled. */
  private handleZoomKey(e: KeyboardEvent): boolean {
    if (!this.doc?.zoomIn) return false; // EPUB: nothing to zoom
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      this.doc.zoomIn();
      return true;
    }
    if (e.key === "-") {
      e.preventDefault();
      this.doc.zoomOut?.();
      return true;
    }
    if (e.key === "0") {
      e.preventDefault();
      this.doc.zoomToFit?.();
      return true;
    }
    return false;
  }

  private bindKeys(): void {
    this.scroller.addEventListener("keydown", (e) => {
      // Zoom first, and only with a modifier: plain +/-/0 are the counter's
      // own keys, and Ctrl/Cmd is also the combination every other app uses
      // for zoom, so it is the one combination guaranteed not to collide.
      if ((e.ctrlKey || e.metaKey) && this.handleZoomKey(e)) return;

      // A page at a time: the arrows and PageUp/PageDown turn the page.
      if (this.doc?.isPageMode?.() && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const turn = { ArrowRight: 1, ArrowLeft: -1, PageDown: 1, PageUp: -1 }[e.key] as 1 | -1 | undefined;
        if (turn) {
          e.preventDefault();
          this.doc.turnPage?.(turn);
          return;
        }
      }

      // Row keys next: they are the synchronised action, and the counter
      // below must not swallow them.
      if (this.handleRowKey(e)) return;

      // Counter keys win when the counter is present, except for scrolling
      // keys with Shift, which move the highlight line.
      if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        this.highlight?.moveLineBy(e.key === "ArrowDown" ? 40 : -40, true);
        this.highlight?.flush();
        return;
      }
      if (e.key === "PageDown" || e.key === "PageUp") {
        e.preventDefault();
        this.highlight?.nudge(e.key === "PageDown" ? 600 : -600, true);
        return;
      }
      // handleKey decides synchronously whether the key counts, so the
      // preventDefault lands in this same event dispatch, before the default
      // action -- an awaited decision would let an arrow key scroll as well
      // as count.
      if (this.counter && this.counter.handleKey(e)) {
        e.preventDefault();
      }
    });

    // A click in the pattern puts the line there only when it was readied
    // for it, by a click on its grip: otherwise a click is for the pattern
    // (a mark, a pin, a word), and the line stays on the row being knitted.
    this.scroller.addEventListener("click", (e) => {
      const line = this.highlight;
      if (!line || e.defaultPrevented || !line.isReady) return;
      const target = e.target as HTMLElement;
      if (target.closest(".highlight-line")) return;
      line.placeAt(e.clientY);
    });
    // Esc: not now.
    this.root.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.highlight?.isReady) {
        e.preventDefault();
        this.highlight.setReady(false);
      }
    });

    // Ctrl/Cmd + wheel zooms, the same combination every other document
    // viewer uses, so the bare wheel is left alone for ordinary scrolling.
    this.scroller.addEventListener(
      "wheel",
      (e) => {
        if (!(e.ctrlKey || e.metaKey) || !this.doc?.zoomIn) return;
        e.preventDefault();
        if (e.deltaY < 0) this.doc.zoomIn();
        else this.doc.zoomOut?.();
      },
      { passive: false },
    );
  }

  private bindPositionSaving(): void {
    // The page readout follows the reading, a frame at a time.
    let pending = false;
    this.scroller.addEventListener("scroll", () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        this.refreshPageReadout();
      });
    }, { passive: true });
    this.refreshPageReadout();
    this.scroller.addEventListener("scroll", () => {
      clearTimeout(this.saveTimer ?? undefined);
      this.saveTimer = window.setTimeout(this.savePosition, 400);
    });
    window.addEventListener("beforeunload", this.savePosition);
  }

  /** Scrolled or clicked by hand since the line was brought into view: left as it is. */
  private lineTouched = false;

  /**
   * Brings the project's line into view, where the knitting is: as the
   * pattern opens, and again as its pages settle at the pane's width (a PDF
   * fits them a moment later), unless it is scrolled by hand meanwhile. A
   * line with no place on a page yet is given one first.
   */
  private settleLine(): void {
    const line = this.highlight;
    if (!line) return;
    this.lineTouched = false;
    const go = () => {
      if (this.destroyed || this.lineTouched || !line.enabled) return;
      if (line.placeIfNew()) line.flush();
      line.show();
    };
    requestAnimationFrame(go);
    window.setTimeout(go, 300);
    window.setTimeout(go, 900);
  }

  /** Writes the reading position back to the database. */
  private savePosition = (): void => {
    if (!this.doc || this.destroyed) return;
    // A project's pattern, with its line, is where the line is: the
    // pattern's own place (as read on its own) is left alone.
    if (this.embedded?.counter && this.highlight?.enabled) return;
    const page = this.doc.currentPage();
    const el = this.doc.pageElement(page);
    // The offset is saved relative to the page, not absolutely: goToPage()
    // adds the page's own offsetTop back on restore, so an absolute value
    // would be counted twice and reopening would land too far down.
    const offset = el ? Math.max(0, Math.round(this.doc.scrollTop - el.offsetTop)) : 0;
    void api.savePosition(this.pattern.id, page, offset);
  };

  private restorePosition(): void {
    if (!this.doc) return;
    if (this.highlight) {
      // Scrolled or clicked by hand, the place is the reader's.
      const mark = () => (this.lineTouched = true);
      this.scroller.addEventListener("wheel", mark, { passive: true });
      this.scroller.addEventListener("pointerdown", mark);
      // Minimised, the pane has no height and forgets how far it was
      // scrolled; shown again, the line is brought back into view.
      let hidden = false;
      this.paneWatch?.disconnect();
      this.paneWatch = new ResizeObserver(() => {
        if (this.destroyed) return;
        if (!this.scroller.clientHeight) {
          hidden = true;
          return;
        }
        if (!hidden) return;
        hidden = false;
        this.settleLine();
      });
      this.paneWatch.observe(this.scroller);
      if (this.highlight.enabled) {
        this.settleLine();
        if (this.highlight.placed) return;
      }
    }
    const { lastPage, lastScroll } = this.pattern;
    if (lastPage > 1) {
      this.doc.goToPage(lastPage, lastScroll);
    } else if (lastScroll > 0) {
      // Page 1 goes through goToPage too: the saved offset is page-relative,
      // and goToPage puts the page's own offsetTop back.
      this.doc.goToPage(1, lastScroll);
    }
  }

  private showError(e: unknown): void {
    const message = e instanceof Error ? e.message : String(e);
    this.scroller.innerHTML = `
      <div class="reader-error">
        <h3>Could not open this pattern</h3>
        <p>${escapeHtml(message)}</p>
        <p class="hint">The file is in the library folder. Adding it again may help.</p>
      </div>`;
  }

  destroy(): void {
    // A place scrolled to within the debounce window is written now, while
    // the document is still here to read it from, rather than lost.
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.savePosition();
    }
    if (this.zoomTimer !== null) {
      clearTimeout(this.zoomTimer);
      this.zoomSave?.();
    }
    this.paneWatch?.disconnect();
    this.paneWatch = null;
    this.destroyed = true;
    if (this.embedded?.counter?.onRowsCounted === this.stepLine) this.embedded.counter.onRowsCounted = null;
    this.beside?.destroy();
    this.beside = null;
    // A note typed within the debounce window has not been written yet; fire
    // the save now rather than losing the text.
    if (this.notesTimer !== null) {
      clearTimeout(this.notesTimer);
      this.notesTimer = null;
      void api.updatePattern(this.pattern);
    }
    // The click-outside dismissal is a document listener, which outlives this
    // view unless removed here.
    if (this.fabDismiss) {
      document.removeEventListener("click", this.fabDismiss);
      this.fabDismiss = null;
    }
    // A window listener outlives the element unless removed, so drop it here.
    window.removeEventListener("beforeunload", this.savePosition);
    this.marks?.detach();
    this.pins?.detach();
    this.abbrTips?.detach();
    this.contents?.close();
    this.search?.close();
    document.removeEventListener("keydown", this.onFindKey, true);
    this.highlight?.detach();
    this.doc?.destroy();
    // Takes this view's listeners with it, so a later reader cannot be acted
    // on by them.
    this.root?.remove();
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * A pattern's status as display text. Known statuses use their label; anything
 * else is shown as written, escaped, rather than interpolated raw into markup.
 */
function statusLabel(status: string): string {
  const label = STATUSES.find((s) => s.value === status)?.label ?? status.replace(/-/g, " ");
  return escapeHtml(label);
}

/** Reads one displayable value out of a pattern, by field name. */
function fieldValue(pattern: Pattern, field: string): string {
  switch (field) {
    case "Designer":
      return pattern.designer;
    case "Difficulty":
      return pattern.difficulty;
    case "Needle size":
      return pattern.needleSize;
    case "Yarn weight":
      return pattern.yarnWeight;
    case "Tags":
      return pattern.tags.join(", ");
    case "Yarn":
      return pattern.notes.includes("Yarn:") ? pattern.notes : "";
    case "Summary":
      return pattern.notes.includes("Yarn:") ? "" : pattern.notes;
    case "Yarn amounts":
      return needsText(pattern.yarnNeeds);
    default:
      return "";
  }
}

const THEME_KEY = "reader-theme";

/**
 * Light or dark reading, for every pattern: a preference rather than pattern
 * data, so it lives in local storage, as the counting sound does.
 */
function readerTheme(): "light" | "dark" {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function setReaderTheme(theme: "light" | "dark"): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Light for this reading only.
  }
}

/**
 * Keeping a PDF as a cheatsheet: whole pages, or a box drawn round part of
 * one. Resolves "pages", "part", or null when cancelled.
 */
function askWholeOrPart(): Promise<"pages" | "part" | null> {
  return new Promise((resolve) => {
    const finish = (answer: "pages" | "part" | null) => {
      dialog.close();
      resolve(answer);
    };
    const dialog = customDialog("Save as cheatsheet", () => finish(null));
    const choice = (label: string, kind: string, answer: "pages" | "part") => {
      const b = dom("button", { class: kind, type: "button", "data-keep": answer }, [label]);
      b.addEventListener("click", () => finish(answer));
      return b;
    };
    const part = choice("Part of a page…", "primary", "part");
    const cancel = dom("button", { class: "ghost", type: "button" }, ["Cancel"]);
    cancel.addEventListener("click", () => finish(null));
    dialog.card.append(
      dom("p", { class: "dialog-message" }, ["Whole pages, or only part of a page (a box drawn around a table or chart, as for a pin)."]),
      dom("div", { class: "dialog-actions" }, [cancel, choice("Whole pages…", "ghost", "pages"), part]),
    );
    dialog.show(part);
  });
}

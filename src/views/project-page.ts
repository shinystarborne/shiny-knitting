import { api, isLive, isRecord, MEASUREMENTS, projectStatusLabel, type KnitSession, type LogEntry, type Masterclass, type MeasureUnit, type Pattern, type Yarn, type YarnUse, type Person, type Project, type ProjectInput, type ProjectStatus, type Tool } from "../api";
import { askForm, askText, askYesNo, dialogOpen, say } from "../dialogs";
import { RowCounter } from "../reader/counter";
import { rememberedBounds } from "../pip";
import { ProjectChart } from "./project-chart";
import { ReaderView } from "../reader/reader";
import { blobBytes, forgetProjectCover, prepareBoardImage, projectCoverUrl } from "../covers";
import { closestEl } from "../dom";
import { copyPicture } from "../copy-picture";
import { openProjectCard } from "./project-card";
import { partShown, showPart } from "./masterclasses";
import { money, parsePrice, projectCost } from "./money";
import { clock, hoursText, isPaused, sessionMs, totalMs, trueCost, typedStart } from "./knit-time";
import { noteActivity } from "../auto-timer";
import { openLightbox } from "../lightbox";
import { projectPictures } from "./project-photos";
import { mountPatternPicker } from "./pattern-picker";
import { Board } from "./board";
import { ProjectLog } from "./project-log";
import { fromDateInput, toDateInput } from "./project-form";
import { describe, tipLabel } from "./tool-filter";
import { latestShoeSize, latestValue, measurementLabel, showLengthWithUnit } from "./measure";
import { longDate } from "./project-form";

export interface ProjectPageHooks {
  back(): void;
  openPattern(id: string): void;
  /** Opens the dialog for choosing its needles and yarn. */
  editLinks(project: Project): void;
  finish(project: Project): void;
  /** After the project was removed. */
  removed(): void;
  /** Opens a chart from its card on the board, coming back here. */
  openChart?(id: string): void;
  /** Opens a calculator, its result to be saved to this project's board. */
  openCalculator?(calc: string, project: Project): void;
}

/** Which each project's page showed last, its board or its log, while the app is open. */
const shownOf = new Map<string, "board" | "log">();

/** The longest side a project cover is kept at. */
const COVER_SIDE = 1000;

/** How the pattern sits on the page: open beside the board, a tab at the edge, or not there. */
type PaneState = "open" | "minimised" | "closed";

/** The narrowest the pattern pane and the board beside it may be, in pixels. */
const PANE_MIN = 340;
const BOARD_MIN = 260;

/**
 * One project's own page: what it is down the side -- a cover, its name and
 * pattern, when it was started and finished, its needles and yarn, notes --
 * and its board filling the rest.
 *
 * Details save as they are changed, as the reader's notes do; there is no
 * Save button to forget.
 */
export class ProjectPage {
  private screen: HTMLElement;
  private projectId: string;
  private hooks: ProjectPageHooks;
  private root!: HTMLElement;
  private project!: Project;
  private patterns: Pattern[] = [];
  private tools: Tool[] = [];
  /** The people a project can be for, and how their measurements are shown. */
  private people: Person[] = [];
  private masterclasses: Masterclass[] = [];
  /** For what it cost: the stash's yarn, what was used, and the currency. */
  private yarns: Yarn[] = [];
  private uses: YarnUse[] = [];
  private currency = "EUR";
  /** This project's spells of knitting, the latest first. */
  private sessions: KnitSession[] = [];
  /** The standard hour's worth, from Settings; null when not said. */
  private hourRate: number | null = null;
  private unit: MeasureUnit = "cm";
  private board: Board | null = null;
  private teardown: (() => void)[] = [];
  /** The name or notes typed and not yet saved. */
  private typingTimer: number | null = null;
  /**
   * The pattern's row counter, the same counts as in the pattern itself. Its
   * element is kept across redraws of the side panel, so it keeps its state.
   */
  private counter: RowCounter | null = null;
  private counterHost: HTMLElement | null = null;
  /** The chart knitted from, under the counter: kept, not rebuilt, as the side is painted again. */
  private chart: ProjectChart | null = null;
  /** The pattern the counter was made for ("" for none); undefined till it is made. */
  private counterPattern: string | undefined = undefined;
  /** The pattern, read beside the board. */
  private reader: ReaderView | null = null;
  /** The project's log, made the first time it is shown. */
  private log: ProjectLog | null = null;

  constructor(screen: HTMLElement, projectId: string, hooks: ProjectPageHooks) {
    this.screen = screen;
    this.projectId = projectId;
    this.hooks = hooks;
  }

  get id(): string {
    return this.projectId;
  }

  async mount(): Promise<void> {
    const projects = await api.listProjects();
    const found = projects.find((p) => p.id === this.projectId);
    if (!found) {
      await say("This project no longer exists.");
      this.hooks.back();
      return;
    }
    this.project = found;
    [this.patterns, this.tools, this.people, this.unit, this.masterclasses] = await Promise.all([
      api.listPatterns({}).catch(() => [] as Pattern[]),
      api.listTools().catch(() => [] as Tool[]),
      api.listPeople().catch(() => [] as Person[]),
      api.getMeasureUnit().catch(() => "cm" as const),
      api.listMasterclasses().catch(() => [] as Masterclass[]),
    ]);
    [this.yarns, this.uses, this.currency, this.sessions, this.hourRate] = await Promise.all([
      api.listYarns({ used: "all" }).catch(() => [] as Yarn[]),
      api.listYarnUsage().catch(() => [] as YarnUse[]),
      api.getCurrency().catch(() => "EUR"),
      api.listKnitSessions(this.projectId).catch(() => [] as KnitSession[]),
      api.getHourRate().catch(() => null),
    ]);
    // A timer running here ticks on the page.
    const tick = window.setInterval(() => this.tickTime(), 1000);
    this.teardown.push(() => window.clearInterval(tick));
    // Started or stopped elsewhere -- the board's timer, the tab bar, the counter -- the side follows.
    const onTimer = () => {
      void api.listKnitSessions(this.projectId).then((sessions) => {
        this.sessions = sessions;
        this.paintTime();
      }).catch(() => {});
    };
    document.addEventListener("knit-timer", onTimer);
    this.teardown.push(() => document.removeEventListener("knit-timer", onTimer));

    this.root = document.createElement("div");
    this.root.className = "project-page";
    this.root.innerHTML = `
      <aside class="project-side"></aside>
      <div class="project-main">
        <div class="seg project-view-switch" role="tablist" aria-label="Show">
          <button data-view="board" role="tab">Board</button>
          <button data-view="log" role="tab">Log</button>
        </div>
        <div class="project-board"></div>
        <section class="project-log" hidden></section>
        <section class="project-pattern" hidden>
          <div class="project-pattern-grip" title="Drag to make the pattern wider or narrower"></div>
          <header class="project-pattern-bar">
            <strong data-el="pattern-title"></strong>
            <button class="ghost" data-pane="full" title="Open the pattern on its own, full size">Open full ↗</button>
            <button class="ghost" data-pane="min" title="Minimise to the edge" aria-label="Minimise">–</button>
            <button class="ghost" data-pane="close" title="Close the pattern" aria-label="Close">×</button>
          </header>
          <div class="project-pattern-body"></div>
        </section>
        <button class="project-pattern-tab" data-pane="restore" hidden title="Show the pattern again">📄 <span>Pattern</span></button>
        <div class="counter-park" hidden></div>
      </div>`;
    this.screen.appendChild(this.root);
    await this.syncCounter();
    this.chart = new ProjectChart(
      () => this.project,
      (p) => (this.project = p),
    );
    // The rows counted move the chart's mark.
    this.root.addEventListener("counter-total", (e) => this.chart?.setTotal((e as CustomEvent<number>).detail));
    this.renderSide();
    await this.chart.load();
    this.chart.setTotal(this.counter?.totalRows ?? 0);
    this.bindPane();

    this.board = new Board(this.root.querySelector<HTMLElement>(".project-board")!, this.projectId, {
      project: () => this.project,
      openPattern: (id) => this.hooks.openPattern(id),
      openLog: () => void this.show("log"),
      openChart: (id) => this.hooks.openChart?.(id),
      openCalculator: (calc) => this.hooks.openCalculator?.(calc, this.project),
      counter: () => this.counterHost,
      parkCounter: (host) => this.root.querySelector(".counter-park")?.appendChild(host),
    });
    await this.board.mount();
    this.board.counterChanged();
    this.root.querySelector(".project-view-switch")!.addEventListener("click", (e) => {
      const view = closestEl(e.target, "[data-view]")?.dataset.view;
      if (view === "board" || view === "log") void this.show(view);
    });
    await this.show(shownOf.get(this.projectId) ?? "board");

    // The pattern comes back the way it was left on this project.
    const was = this.savedPane();
    if (this.project.patternId && was !== "closed") await this.openPane(was);

    // The count keys count here too, away from the pattern: a row, or a
    // counter's own key. Not while typing, nor inside the pattern, which
    // counts for itself.
    // Only with the counter on the board: without it, the keys are left alone.
    const onKey = (e: KeyboardEvent) => {
      if (!this.counter || !this.board?.hasCounter() || dialogOpen() || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.closest?.("input, textarea, select, [contenteditable], .project-pattern")) return;
      if (this.counter.handleCountKey(e)) e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    this.teardown.push(() => document.removeEventListener("keydown", onKey));

    // A picture pasted while the cover is chosen is the cover.
    const onPaste = (e: ClipboardEvent) => {
      if (!(document.activeElement as HTMLElement | null)?.closest?.("[data-cover]")) return;
      const file = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === "file" && i.type.startsWith("image/"))?.getAsFile();
      if (!file) return;
      e.preventDefault();
      void this.setCover(file);
    };
    document.addEventListener("paste", onPaste);
    this.teardown.push(() => document.removeEventListener("paste", onPaste));
  }

  /** Saves the name or notes still being typed, and takes the page down. */
  destroy(): void {
    if (this.typingTimer !== null) {
      clearTimeout(this.typingTimer);
      this.typingTimer = null;
      void this.saveDetails();
    }
    for (const undo of this.teardown) undo();
    this.reader?.destroy();
    this.reader = null;
    this.log?.destroy();
    this.board?.destroy();
    this.root?.remove();
  }

  /** Shows the board, or the log, which is read the first time it is shown. */
  private async show(view: "board" | "log"): Promise<void> {
    shownOf.set(this.projectId, view);
    for (const b of this.root.querySelectorAll<HTMLElement>("[data-view]")) {
      b.classList.toggle("on", b.dataset.view === view);
      b.setAttribute("aria-selected", String(b.dataset.view === view));
    }
    this.root.querySelector<HTMLElement>(".project-board")!.hidden = view !== "board";
    const host = this.root.querySelector<HTMLElement>(".project-log")!;
    host.hidden = view !== "log";
    // Each side catches up with what was written in the other: the log on
    // its page, or its card on the board.
    if (view === "log" && !this.log) {
      this.log = new ProjectLog(host, this.projectId);
      await this.log.mount();
    } else if (view === "log") {
      await this.log?.reload();
    } else if (this.log) {
      await this.board?.refreshLog();
    }
  }

  /** Re-reads the project after a dialog changed it: needles, yarn, finishing. */
  async refresh(): Promise<void> {
    // Only a project that is gone takes the page away; one that could not be
    // read just now leaves it as it is, and says so.
    let projects: Project[];
    try {
      projects = await api.listProjects();
    } catch (err) {
      return void (await say(`The project could not be read again: ${err instanceof Error ? err.message : String(err)}`, "Project"));
    }
    const found = projects.find((p) => p.id === this.projectId);
    if (!found) return this.hooks.removed();
    this.project = found;
    this.tools = await api.listTools().catch(() => this.tools);
    this.people = await api.listPeople().catch(() => this.people);
    this.unit = await api.getMeasureUnit().catch(() => this.unit);
    // Changed in Settings with the page open: the standard hour and the currency.
    this.hourRate = await api.getHourRate().catch(() => this.hourRate);
    this.currency = await api.getCurrency().catch(() => this.currency);
    await this.syncCounter();
    this.renderSide();
    await this.board?.refreshLinked();
    // A status change or finishing writes a milestone.
    await this.log?.reload();
  }

  private renderSide(): void {
    const p = this.project;
    const side = this.root.querySelector<HTMLElement>(".project-side")!;
    // Finished or frogged: what it used is a record now.
    const finished = isRecord(p.status);
    const plan = p.status === "planned";
    const tools = p.toolIds.map((id) => this.tools.find((t) => t.id === id)).filter((t): t is Tool => !!t);
    // A name or notes typed and not saved yet (the save waits for typing to
    // stop) are carried into the new side: drawn from the project as saved,
    // they would be put back as they were, and the save that follows would
    // store that.
    const typed = this.typingTimer === null
      ? null
      : Object.fromEntries(["name", "notes"].map((f) => [f, side.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-f="${f}"]`)?.value]));
    side.innerHTML = `
      <button class="ghost back" data-act="back">← Projects</button>

      <div class="project-cover" data-cover tabindex="0" title="Click to enlarge. Paste a picture with Ctrl+V, drop one, or choose one.">
        <span class="project-cover-empty">Cover: click and paste, drop a picture, or choose one</span>
      </div>
      <div class="project-cover-actions">
        <button class="ghost" data-act="cover-file">Choose…</button>
        <button class="ghost" data-act="cover-copy" title="Copy the cover" ${p.coverPath ? "" : "hidden"}>Copy</button>
        <button class="ghost" data-act="cover-remove" ${p.coverPath ? "" : "hidden"}>Remove</button>
        <button class="ghost" data-act="card" title="A card to share: photos, pattern, yarn, needles and size">Share card…</button>
      </div>

      <input class="project-title" data-f="name" value="${esc(p.name)}" aria-label="Project name" />
      ${
        plan
          ? `<div class="project-plan-head"><span class="pill project-planned">Planned${p.planWhen || p.planDate ? `: ${esc([p.planWhen, p.planDate ? longDate(p.planDate) : ""].filter(Boolean).join(", "))}` : ""}</span>
               <button class="primary" data-act="start-plan" title="Starts the project today: the pattern goes in progress, the yarn and needles in use">Start knitting</button></div>`
          : p.status === "finished"
          ? `<span class="pill project-finished">Finished</span>`
          : `<label class="field project-status"><span>Status</span>
              <select data-f="status" title="Paused keeps the needles and yarn in use; frogged frees them">
                ${(["active", "paused", "frogged"] as ProjectStatus[])
                  .map((s) => `<option value="${s}" ${p.status === s ? "selected" : ""}>${s === "active" && p.status === "frogged" ? "Active (start again)" : projectStatusLabel(s)}</option>`)
                  .join("")}
              </select></label>`
      }

      <div class="field">
        <span>Pattern</span>
        <div data-el="pattern-pick"></div>
      </div>
      ${
        p.patternId
          ? `<div class="project-pattern-links">
               <button class="ghost" data-act="show-pattern" title="Read the pattern here, beside the board">📄 Show the pattern here</button>
               <button class="link" data-act="open-pattern" title="Open the pattern on its own">Open it full ↗</button>
             </div>
             <div data-el="chart"></div>`
          : ""
      }
      ${this.masterclassHtml()}

      <label class="field">
        <span>For</span>
        <select data-f="person">
          <option value="">No one in particular</option>
          ${this.people.map((pe) => `<option value="${esc(pe.id)}" ${pe.id === p.personId ? "selected" : ""}>${esc(pe.name)}</option>`).join("")}
        </select>
        ${this.people.length ? "" : `<span class="hint">People are added in the People tab.</span>`}
      </label>
      ${this.personMeasures()}

${plan ? "" : `      <div class="project-side-dates">
        <label class="field"><span>Started</span><input type="date" data-f="started" value="${toDateInput(p.startedAt)}" /></label>
        <label class="field"><span>${p.status === "frogged" ? "Frogged" : "Finished"}</span>${
          finished
            ? `<input type="date" data-f="finished" value="${toDateInput(p.finishedAt ?? Date.now())}" />`
            : `<button class="ghost" data-act="finish" title="Release the needles and record the leftover yarn">Finish…</button>`
        }</label>
      </div>`}
      <label class="field"><span>Size knitted</span><input data-f="size" value="${esc(p.size)}" placeholder="e.g. M, or the 2nd size" maxlength="100" /></label>
      ${this.costHtml()}
      ${plan ? "" : this.timeHtml()}

      <div class="side-section">
        <h3>Needles, hooks &amp; cables</h3>
        ${tools.length ? `<ul class="tool-list record">${tools.map((t) => `<li><span>${esc(describe(t))}${p.toolTips?.[t.id] ? ` — ${tipLabel(p.toolTips[t.id])}` : ""}</span></li>`).join("")}</ul>` : `<p class="hint">None${finished ? " recorded" : " yet"}.</p>`}
        <h3>Yarn</h3>
        ${
          p.yarns.length
            ? `<ul class="tool-list record">${p.yarns
                .map((y) => {
                  const left = y.leftoverGrams === null ? "" : y.leftoverGrams === 0 ? " · used up" : ` · ${y.leftoverGrams} g left`;
                  const takes = y.plannedGrams && !finished ? ` · will take ${y.plannedGrams} g` : "";
                  const change = p.status === "finished" ? ` <button class="link" data-act="leftover" data-id="${esc(y.id)}" title="Correct the amount left at the finish">Change</button>` : "";
                  return `<li><span>${esc(`${this.yarnLabel(y)}${y.dyeLot ? ` — lot ${y.dyeLot}` : ""}${takes}${left}`)}</span>${change}</li>`;
                })
                .join("")}</ul>`
            : `<p class="hint">None${finished ? " recorded" : " yet"}.</p>`
        }
        ${finished ? "" : `<button class="ghost" data-act="edit-links">${plan ? "Choose yarn…" : "Choose needles &amp; yarn…"}</button>`}
      </div>

      <label class="field">
        <span>Notes</span>
        <textarea data-f="notes" placeholder="Size made, changes to the pattern, who it is for…">${esc(p.notes)}</textarea>
      </label>

      <button class="ghost danger-text" data-act="remove">Remove project</button>
    `;
    const chartSlot = side.querySelector('[data-el="chart"]');
    if (chartSlot && this.chart) chartSlot.replaceWith(this.chart.host);
    mountPatternPicker(side.querySelector<HTMLElement>('[data-el="pattern-pick"]')!, this.patterns, p.patternId);
    if (typed) {
      for (const [f, v] of Object.entries(typed)) {
        const field = side.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-f="${f}"]`);
        if (field && v !== undefined) field.value = v;
      }
    }
    side.onclick = (e) => void this.onClick(e);
    side.onchange = (e) => void this.onChange(e);
    // The name and notes save a moment after typing stops, too, so nothing
    // typed is lost to opening another page before the field is left.
    side.oninput = (e) => {
      const f = (e.target as HTMLElement).dataset.f;
      if (f !== "name" && f !== "notes") return;
      if (this.typingTimer !== null) clearTimeout(this.typingTimer);
      this.typingTimer = window.setTimeout(() => {
        this.typingTimer = null;
        void this.saveDetails();
      }, 800);
    };
    const cover = side.querySelector<HTMLElement>("[data-cover]")!;
    cover.ondragover = (e) => {
      e.preventDefault();
      cover.classList.add("over");
    };
    cover.ondragleave = () => cover.classList.remove("over");
    cover.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      cover.classList.remove("over");
      const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) void this.setCover(file);
    };
    void this.paintCover();
  }

  /**
   * The latest measurements of the person it is for: every one they have,
   * since which matter depends on what is being knitted.
   */
  /**
   * The masterclass it is knitted along with: chosen from the ones kept, and
   * played here (YouTube's), or opened in the browser.
   */
  private masterclassHtml(): string {
    const p = this.project;
    const m = this.masterclasses.find((x) => x.id === p.masterclassId);
    if (!this.masterclasses.length && !m) return "";
    return `
      <div class="field project-masterclass">
        <span>Masterclass</span>
        <select data-f="masterclass" title="A masterclass to follow along with">
          <option value="">None</option>
          ${this.masterclasses.map((x) => `<option value="${esc(x.id)}" ${x.id === p.masterclassId ? "selected" : ""}>${esc(x.title)}${x.channel ? ` (${esc(x.channel)})` : ""}</option>`).join("")}
        </select>
        ${m ? this.masterclassPartHtml(m) : ""}
      </div>`;
  }

  /**
   * What it cost: its yarn, by what it used or plans to take at the yarn's
   * price a ball or 100 g, and its pattern; tools are not counted. Says what has no
   * price, and nothing at all when nothing has one.
   */
  private costHtml(): string {
    const c = projectCost(this.project, this.yarns, this.patterns, this.uses);
    if (!c.total && !c.unknown.length) return "";
    const parts = [c.yarn ? `yarn ${money(c.yarn, this.currency)}` : "", c.pattern ? `pattern ${money(c.pattern, this.currency)}` : ""].filter(Boolean).join(", ");
    return `
      <div class="field project-cost-field"><span>Cost</span>
        <p class="project-cost" data-el="cost"><b>${money(c.total, this.currency)}</b>${parts ? ` <span class="hint">${esc(parts)}</span>` : ""}</p>
        ${c.unknown.length ? `<p class="hint">Not counted (no price or amount): ${esc(c.unknown.join(", "))}.</p>` : ""}
      </div>`;
  }

  /**
   * Knitting time: the total, the timer (Start, or Stop with its clock) while
   * the project is being knitted, time added by hand, and the spells, each
   * to put right or remove. With a cost, what it came to an hour.
   */
  private timeHtml(): string {
    const live = isLive(this.project.status);
    const running = this.sessions.find((s) => s.endedAt === null);
    const total = totalMs(this.sessions);
    const cost = projectCost(this.project, this.yarns, this.patterns, this.uses).total;
    const at = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    const n = this.sessions.length;
    return `
      <div class="side-section knit-time" data-el="knit-time">
        <h3>Knitting time</h3>
        <p class="knit-total"><b data-el="knit-total">${n ? hoursText(total) : "Not timed yet"}</b>${n ? ` <span class="hint">in ${n} session${n === 1 ? "" : "s"}</span>` : ""}</p>
        ${this.rateHtml()}
        ${this.worthHtml(cost, total)}
        <div class="knit-actions">
          ${
            live
              ? running
                ? `<button class="primary knit-stop" data-act="knit-stop" title="Stop the timer">■ Stop <span class="knit-clock" data-el="knit-clock">${clock(sessionMs(running))}</span></button>
                   <button class="ghost knit-pause" data-act="knit-pause" title="${isPaused(running) ? "Resume the same session" : "Pause: the break is not counted"}">${isPaused(running) ? "▶ Resume" : "⏸ Pause"}</button>`
                : `<button class="ghost knit-start" data-act="knit-start" title="Times the knitting from start to stop. Keeps running with the app closed.">▶ Start knitting</button>`
              : ""
          }
          <button class="link" data-act="knit-add" title="Time knitted without the timer">+ Add time by hand</button>
        </div>
        ${
          n
            ? `<details class="knit-sittings"><summary>Sessions</summary><ul>${this.sessions
                .map(
                  (s) => `<li>
                    <span>${esc(longDate(s.startedAt))} · ${at(s.startedAt)}${s.endedAt ? `–${at(s.endedAt)}` : " – now"}</span>
                    <b>${hoursText(sessionMs(s))}</b>
                    <button class="link" data-act="knit-change" data-id="${esc(s.id)}" title="Correct the date or time, e.g. a timer left running">Change</button>
                    <button class="card-remove" data-act="knit-remove" data-id="${esc(s.id)}" title="Remove this session">×</button>
                  </li>`,
                )
                .join("")}</ul></details>`
            : ""
        }
      </div>`;
  }

  /** The hour's worth for this project: its own, else the standard; null when neither is said. */
  private rate(): number | null {
    return this.project.hourRate ?? this.hourRate;
  }

  /**
   * The hour's worth, always shown: the standard from Settings, or the one of
   * its own typed over it, with a way back to the standard.
   */
  private rateHtml(): string {
    const own = this.project.hourRate != null;
    const shown = this.rate();
    const standard = this.hourRate === null ? "none in Settings" : `${esc(money(this.hourRate, this.currency))} in Settings`;
    return `
      <label class="field knit-rate-field">
        <span>Hour cost</span>
        <input data-rate inputmode="decimal" value="${shown === null ? "" : esc(String(shown))}" placeholder="e.g. 15" />
        <em class="hint" data-el="rate-hint">${
          own
            ? `This project only (${standard}). <button type="button" class="link" data-act="rate-standard">Use the one in Settings</button>`
            : this.hourRate === null
              ? "Set for all projects in Settings → Prices, or here for this project only."
              : "From Settings. A different amount here applies to this project only."
        }</em>
      </label>`;
  }

  /**
   * What it really costs: what it cost and its knitting time at what an hour
   * is worth, once there is time to count.
   */
  private worthHtml(cost: number, ms: number): string {
    const rate = this.rate();
    if (!ms || rate === null) return "";
    return `<p class="knit-worth" data-el="knit-worth">Project cost with time: <b>${esc(money(trueCost(cost, ms, rate), this.currency))}</b></p>`;
  }

  /** A yarn on the project by its name and colour: three colours of one yarn are otherwise three of the same line. */
  private yarnLabel(y: Project["yarns"][number]): string {
    const colourway = this.yarns.find((x) => x.id === y.yarnId)?.colourway.trim();
    return colourway && !y.yarnName.includes(colourway) ? `${y.yarnName} · ${colourway}` : y.yarnName;
  }

  /**
   * What is left of one of its yarns, said again after the finish: the
   * difference goes back into the stash, or comes out of it, and what it
   * cost follows what it used.
   */
  private async changeLeftover(entryId: string): Promise<void> {
    const y = this.project.yarns.find((x) => x.id === entryId);
    if (!y) return;
    const typed = await askText(`Grams of ${this.yarnLabel(y)} left after the project (0 for none):`, {
      title: "Yarn left",
      value: y.leftoverGrams == null ? "" : String(y.leftoverGrams),
      okLabel: "Save",
    });
    if (typed === null) return;
    const raw = typed.trim().replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(raw)) return void (await say(`“${typed.trim()}” is not a number of grams.`, "Yarn left"));
    try {
      this.project = await api.changeLeftover(this.projectId, entryId, Math.round(Number(raw)));
    } catch (err) {
      return void (await say(err instanceof Error ? err.message : String(err), "Yarn left"));
    }
    [this.yarns, this.uses] = await Promise.all([api.listYarns({ used: "all" }).catch(() => this.yarns), api.listYarnUsage().catch(() => this.uses)]);
    this.renderSide();
  }

  /** Keeps this project's hour's worth -- null for the standard -- and draws the time again. */
  private async setRate(rate: number | null): Promise<void> {
    try {
      this.project = await api.setProjectHourRate(this.projectId, rate);
    } catch (err) {
      return void (await say(err instanceof Error ? err.message : String(err), "Knitting time"));
    }
    this.paintTime();
  }

  /** Draws the knitting time again, the sittings left open if they were. */
  private paintTime(): void {
    const box = this.root.querySelector<HTMLElement>('[data-el="knit-time"]');
    if (!box) return;
    const open = box.querySelector<HTMLDetailsElement>(".knit-sittings")?.open ?? false;
    box.outerHTML = this.timeHtml();
    const details = this.root.querySelector<HTMLDetailsElement>('[data-el="knit-time"] .knit-sittings');
    if (details) details.open = open;
  }

  /** The timer shown, from the tab bar: the board's card, or else the side's. */
  showTimer(): void {
    if (this.board?.showTimer()) return;
    const box = this.root.querySelector<HTMLElement>('[data-el="knit-time"]');
    if (!box) return;
    box.scrollIntoView({ block: "center", behavior: "smooth" });
    box.classList.remove("timer-shown");
    void box.offsetWidth;
    box.classList.add("timer-shown");
  }

  /** A second on: the running clock and the total. */
  private tickTime(): void {
    const running = this.sessions.find((s) => s.endedAt === null);
    if (!running || isPaused(running)) return;
    const clockEl = this.root.querySelector('[data-el="knit-clock"]');
    if (clockEl) clockEl.textContent = clock(sessionMs(running));
    const totalEl = this.root.querySelector('[data-el="knit-total"]');
    if (totalEl) totalEl.textContent = hoursText(totalMs(this.sessions));
  }

  /** Reads this project's time again, draws it, and tells the app a timer changed. */
  private async reloadTime(): Promise<void> {
    this.sessions = await api.listKnitSessions(this.projectId).catch(() => this.sessions);
    this.paintTime();
    this.root.dispatchEvent(new CustomEvent("knit-timer", { bubbles: true }));
  }

  /** Asks for a sitting's day, start and length: for one added, or put right. */
  private async askTime(title: string, s: KnitSession | null): Promise<{ startedAt: number; seconds: number } | null> {
    const length = s ? Math.round(sessionMs(s) / 60000) : 60;
    const answer = await askForm(
      [
        { label: "Day", value: toDateInput(s?.startedAt ?? Date.now()), placeholder: "YYYY-MM-DD" },
        ...(s ? [{ label: "Started at", value: new Date(s.startedAt).toTimeString().slice(0, 5), placeholder: "e.g. 19:30" }] : []),
        { label: "Hours", value: String(Math.floor(length / 60)), type: "number" as const },
        { label: "Minutes", value: String(length % 60), type: "number" as const },
      ],
      { title, okLabel: s ? "Save" : "Add" },
    );
    if (!answer) return null;
    const seconds = Math.round((Number(answer.Hours || 0) * 60 + Number(answer.Minutes || 0)) * 60);
    if (!Number.isFinite(seconds) || seconds < 60) {
      await say("A session must be at least a minute long.", title);
      return null;
    }
    let startedAt = typedStart(answer.Day, seconds);
    if (s && startedAt !== null) {
      const t = /^(\d{1,2})[:.](\d{2})$/.exec((answer["Started at"] ?? "").trim());
      if (t) {
        const day = new Date(startedAt);
        startedAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(t[1]), Number(t[2])).getTime();
      }
    }
    if (startedAt === null) {
      await say("Date format: 2026-10-18.", title);
      return null;
    }
    return { startedAt, seconds };
  }

  /** The masterclass's video watched here: one of its videos, chosen when it has several. */
  private masterclassPartHtml(m: Masterclass): string {
    const part = partShown(m, `project:${this.projectId}`);
    return `
      ${
        m.parts.length > 1
          ? `<select data-f="mc-part" aria-label="Which of its videos" title="Which of its videos">${m.parts
              .map((x, i) => `<option value="${esc(x.id)}" ${x.id === part.id ? "selected" : ""}>${i + 1}. ${esc(x.title)}${x.watched ? " ✓" : ""}</option>`)
              .join("")}</select>`
          : ""
      }
      <div class="project-pattern-links">
        ${part.videoId ? `<button class="ghost" data-act="mc-board" title="Play the video on the board">🎬 Add to board</button>` : ""}
        <button class="link" data-act="mc-open" title="Open in the browser">Open ↗</button>
      </div>`;
  }

  private personMeasures(): string {
    const person = this.people.find((pe) => pe.id === this.project.personId);
    if (!person) return "";
    const keys = [...MEASUREMENTS.map((m) => m.key as string), ...person.extra.map((e) => `x:${e}`)];
    const known = keys.map((key) => ({ key, v: latestValue(person, key) })).filter((m) => m.v);
    const shoe = latestShoeSize(person);
    const newest = known.reduce((at, m) => Math.max(at, m.v!.at), 0);
    const rows = [
      ...known.map((m) => `<li><span>${esc(measurementLabel(m.key))}</span><b>${esc(showLengthWithUnit(m.v!.cm, this.unit))}</b></li>`),
      ...(shoe ? [`<li><span>Shoe size</span><b>${esc(shoe)}</b></li>`] : []),
    ];
    return `
      <div class="side-section project-person">
        <h3>${esc(person.name)}'s measurements${newest ? ` <span class="hint">${esc(longDate(newest))}</span>` : ""}</h3>
        ${rows.length ? `<ul class="person-measures">${rows.join("")}</ul>` : `<p class="hint">None taken yet.</p>`}
        <button class="link" data-act="open-person">${rows.length ? "All measurements" : "Add measurements"} ↗</button>
      </div>`;
  }

  private async paintCover(): Promise<void> {
    const box = this.root.querySelector<HTMLElement>("[data-cover]");
    if (!box) return;
    const url = this.project.coverPath ? await projectCoverUrl(this.projectId) : null;
    box.style.backgroundImage = url ? `url("${url}")` : "";
    box.classList.toggle("filled", !!url);
  }

  private async setCover(file: Blob): Promise<void> {
    const prepared = await prepareBoardImage(file, COVER_SIDE);
    if (!prepared) return void (await say("This file is not a readable picture.", "Cover"));
    try {
      await api.setProjectCover(this.projectId, await blobBytes(prepared.blob));
    } catch (err) {
      return void (await say(err instanceof Error ? err.message : String(err), "Cover"));
    }
    forgetProjectCover(this.projectId);
    this.project.coverPath = "set";
    this.root.querySelector<HTMLElement>('[data-act="cover-remove"]')!.hidden = false;
    this.root.querySelector<HTMLElement>('[data-act="cover-copy"]')!.hidden = false;
    await this.paintCover();
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    // The cover, clicked, opens big, the log's photos after it.
    if (!btn && (e.target as HTMLElement).closest("[data-cover].filled")) {
      const entries = await api.listProjectLog(this.projectId).catch(() => [] as LogEntry[]);
      return openLightbox(projectPictures(this.projectId, true, entries), 0, "The photo");
    }
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === "back") this.hooks.back();
    if (act === "open-pattern" && this.project.patternId) this.hooks.openPattern(this.project.patternId);
    if (act === "show-pattern") await this.openPane("open");
    if (act === "edit-links") this.hooks.editLinks(this.project);
    if (act === "open-person" && this.project.personId) {
      this.root.dispatchEvent(new CustomEvent("open-person", { bubbles: true, detail: this.project.personId }));
    }
    if (act === "finish") this.hooks.finish(this.project);
    if (act === "rate-standard") return this.setRate(null);
    if (act === "leftover" && btn.dataset.id) return this.changeLeftover(btn.dataset.id);
    if (act === "knit-start" || act === "knit-stop" || act === "knit-pause") {
      try {
        if (act === "knit-start") await api.startKnitting(this.projectId);
        else if (act === "knit-stop") await api.stopKnitting();
        else if (isPaused(this.sessions.find((s) => s.endedAt === null))) {
          await api.resumeKnitting();
          noteActivity(this.projectId);
        } else await api.pauseKnitting();
      } catch (err) {
        return void (await say(err instanceof Error ? err.message : String(err), "Knitting time"));
      }
      await this.reloadTime();
    }
    if (act === "knit-add" || act === "knit-change") {
      const s = act === "knit-change" ? (this.sessions.find((x) => x.id === btn.dataset.id) ?? null) : null;
      const time = await this.askTime(s ? "Edit session" : "Add knitting time", s);
      if (!time) return;
      try {
        if (s) await api.changeKnitSession(s.id, time.startedAt, time.seconds);
        else await api.addKnitTime(this.projectId, time.startedAt, time.seconds);
      } catch (err) {
        return void (await say(err instanceof Error ? err.message : String(err), "Knitting time"));
      }
      await this.reloadTime();
    }
    if (act === "knit-remove" && btn.dataset.id) {
      if (!(await askYesNo("Remove this session from the knitting time?", { title: "Knitting time", okLabel: "Remove", danger: true }))) return;
      try {
        await api.deleteKnitSession(btn.dataset.id);
      } catch (err) {
        return void (await say(err instanceof Error ? err.message : String(err), "Knitting time"));
      }
      await this.reloadTime();
    }
    if (act === "start-plan") {
      try {
        this.project = await api.setProjectStatus(this.projectId, "active");
      } catch (err) {
        return void (await say(err instanceof Error ? err.message : String(err), "Start knitting"));
      }
      this.renderSide();
      void this.log?.reload();
    }
    if (act === "cover-file") {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.addEventListener("change", () => {
        const file = input.files?.[0];
        if (file) void this.setCover(file);
      });
      input.click();
    }
    if (act === "cover-copy") await copyPicture(projectCoverUrl(this.projectId), "The cover");
    if (act === "mc-board") {
      const m = this.masterclasses.find((x) => x.id === this.project.masterclassId);
      if (m) {
        if (shownOf.get(this.projectId) !== "board") await this.show("board");
        await this.board?.addVideo(m.id, partShown(m, `project:${this.projectId}`));
      }
    }
    if (act === "mc-open") {
      const m = this.masterclasses.find((x) => x.id === this.project.masterclassId);
      if (m) await api.openLink(partShown(m, `project:${this.projectId}`).url).catch((err) => say(err instanceof Error ? err.message : String(err), "Masterclass"));
    }
    if (act === "card") {
      await openProjectCard(this.project, {
        changed: (p) => {
          this.project = p;
          const size = this.root.querySelector<HTMLInputElement>('[data-f="size"]');
          if (size) size.value = p.size;
        },
      });
    }
    if (act === "cover-remove") {
      try {
        await api.removeProjectCover(this.projectId);
      } catch (err) {
        return void (await say(err instanceof Error ? err.message : String(err), "Cover"));
      }
      forgetProjectCover(this.projectId);
      this.project.coverPath = "";
      btn.hidden = true;
      this.root.querySelector<HTMLElement>('[data-act="cover-copy"]')!.hidden = true;
      await this.paintCover();
    }
    if (act === "remove") {
      const what = isLive(this.project.status) ? " Its needles and yarn become free again; they are not deleted." : "";
      if (!(await askYesNo(`Remove the project “${this.project.name}” and its board?${what} This cannot be undone.`, { title: "Remove project", okLabel: "Remove", danger: true }))) return;
      try {
        await api.deleteProject(this.projectId);
      } catch (err) {
        return void (await say(err instanceof Error ? err.message : String(err), "Remove project"));
      }
      this.hooks.removed();
    }
  }

  /** Every detail saves as soon as it is changed. */
  private async onChange(e: Event): Promise<void> {
    // This project's hour's worth: its own, or the standard again when it is that, or nothing.
    const rateInput = (e.target as HTMLElement).closest<HTMLInputElement>("[data-rate]");
    if (rateInput) {
      const typed = rateInput.value.trim();
      const rate = typed ? parsePrice(typed) : null;
      if (typed && rate === null) return void (await say("Hour cost must be a number, like 15 or 12,50.", "Knitting time"));
      return this.setRate(rate === null || rate === this.hourRate ? null : rate);
    }
    const f = (e.target as HTMLElement).dataset.f;
    if (!f) return;
    if (f === "status") return void (await this.changeStatus((e.target as HTMLSelectElement).value as ProjectStatus));
    // Another of the masterclass's videos, to watch here.
    if (f === "mc-part") {
      showPart(`project:${this.projectId}`, (e.target as HTMLSelectElement).value);
      return this.renderSide();
    }
    // The masterclass is saved on its own, as who it is for is.
    if (f === "masterclass") {
      try {
        this.project = await api.setProjectMasterclass(this.projectId, (e.target as HTMLSelectElement).value);
      } catch (err) {
        await say(err instanceof Error ? err.message : String(err), "Project");
      }
      return this.renderSide();
    }
    // The size is saved on its own, as who it is for is.
    if (f === "size") {
      try {
        this.project = await api.setProjectSize(this.projectId, (e.target as HTMLInputElement).value);
      } catch (err) {
        await say(err instanceof Error ? err.message : String(err), "Project");
      }
      return;
    }
    // Who it is for is saved on its own, so saving the details never clears it.
    if (f === "person") {
      try {
        this.project = await api.setProjectPerson(this.projectId, (e.target as HTMLSelectElement).value || null);
      } catch (err) {
        await say(err instanceof Error ? err.message : String(err), "Project");
      }
      return this.renderSide();
    }
    if (this.typingTimer !== null) {
      clearTimeout(this.typingTimer);
      this.typingTimer = null;
    }
    if (!(await this.saveDetails())) return;
    // A different pattern has its own counter, and its own pages to show.
    if (f === "pattern") {
      this.closePane();
      await this.syncCounter();
      // A new pattern is a milestone.
      void this.log?.reload();
    }
    // The pattern decides the Open link; the rest is already as typed.
    if (f === "pattern" || f === "name") this.renderSide();
  }

  // ---------- the pattern's counter ----------

  /**
   * The project's counter: for its pattern, or for the project alone when it
   * has none. A new one when the pattern changed; what was counted without a
   * pattern goes on with the one put on, and back when it is taken off.
   */
  private async syncCounter(): Promise<void> {
    const patternId = this.project.patternId ?? "";
    if (patternId === this.counterPattern) return;
    this.counterPattern = patternId;
    this.counterHost?.remove();
    this.counterHost = null;
    this.counter = null;
    const host = document.createElement("div");
    host.className = "side-section project-counter";
    // The project's own counter: two projects from one pattern each count their own rows.
    const counter = new RowCounter(host, patternId, this.projectId);
    this.counterHost = host;
    this.counter = counter;
    // Its place is the board's card, if one is put there: kept in the page till then.
    this.root?.querySelector(".counter-park")?.appendChild(host);
    this.board?.counterChanged();
    await counter.refresh().catch(() => {});
    // A picture in picture counting this project goes on with its new pattern.
    const pip = await api.pipStatus().catch(() => null);
    if (pip?.open && pip.projectId === this.projectId && pip.patternId !== patternId) {
      await api.openCounterPip(patternId, this.projectId, rememberedBounds()).catch(() => {});
    }
  }

  // ---------- the pattern beside the board ----------

  private paneKey(): string {
    return `project-pattern:${this.projectId}`;
  }

  private savedPane(): PaneState {
    try {
      // Open unless it was closed here: the pattern beside the board is how a project is knitted.
      const v = localStorage.getItem(this.paneKey());
      return v === "closed" || v === "minimised" ? v : "open";
    } catch {
      return "open";
    }
  }

  private setPane(state: PaneState): void {
    const section = this.root.querySelector<HTMLElement>(".project-pattern")!;
    section.hidden = state !== "open";
    this.root.querySelector<HTMLElement>(".project-pattern-tab")!.hidden = state !== "minimised";
    this.root.classList.toggle("pattern-open", state === "open");
    try {
      localStorage.setItem(this.paneKey(), state);
    } catch {
      // Remembering how the page was left is a nicety.
    }
    // A PDF fits its pages to the width it has, which just changed.
    if (state === "open") requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  }

  /** Shows the pattern beside the board, reading it in first if it is not there yet. */
  private async openPane(state: PaneState = "open"): Promise<void> {
    const patternId = this.project.patternId;
    if (!patternId || !this.counter) return;
    this.applyWidth();
    if (!this.reader) {
      let pattern: Pattern;
      try {
        pattern = await api.getPattern(patternId);
      } catch {
        return void (await say("That pattern could not be opened. It may have been removed.", "Pattern"));
      }
      this.root.querySelector<HTMLElement>('[data-el="pattern-title"]')!.textContent = pattern.title;
      this.root.querySelector<HTMLElement>(".project-pattern-tab span")!.textContent = pattern.title;
      // Shown before it is read in, so its pages are laid out at the pane's width.
      this.setPane(state);
      const body = this.root.querySelector<HTMLElement>(".project-pattern-body")!;
      body.innerHTML = "";
      this.reader = new ReaderView(body, pattern, "focus", {
        counter: this.counter,
        projectId: this.projectId,
        // A pin put on the board from the pattern shows on it at once.
        boardChanged: () => void this.board?.reloadItems(),
      });
      await this.reader.mount();
      return;
    }
    this.setPane(state);
  }

  private closePane(): void {
    this.reader?.destroy();
    this.reader = null;
    if (this.root) this.setPane("closed");
  }

  private widthKey = "project-pattern-width";

  /** The pane's width as it was last left, kept within the page. */
  private applyWidth(px?: number): void {
    const main = this.root.querySelector<HTMLElement>(".project-main")!;
    let width = px;
    if (width === undefined) {
      try {
        width = Number(localStorage.getItem(this.widthKey)) || 0;
      } catch {
        width = 0;
      }
    }
    const room = main.clientWidth || window.innerWidth - 320;
    if (!width) width = Math.round(room * 0.5);
    width = Math.max(PANE_MIN, Math.min(room - BOARD_MIN, width));
    main.style.setProperty("--pattern-width", `${width}px`);
  }

  private bindPane(): void {
    const main = this.root.querySelector<HTMLElement>(".project-main")!;
    main.addEventListener("click", (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>("[data-pane]")?.dataset.pane;
      if (act === "min") this.setPane("minimised");
      if (act === "restore") void this.openPane("open");
      if (act === "close") this.closePane();
      if (act === "full" && this.project.patternId) this.hooks.openPattern(this.project.patternId);
    });
    // Dragging the pane's left edge makes it wider or narrower.
    const grip = this.root.querySelector<HTMLElement>(".project-pattern-grip")!;
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      try {
        grip.setPointerCapture(e.pointerId);
      } catch {
        // A pointer already gone: the drag goes on without the capture.
      }
      main.classList.add("resizing");
      const right = main.getBoundingClientRect().right;
      const move = (ev: PointerEvent) => this.applyWidth(Math.round(right - ev.clientX));
      const up = () => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", up);
        grip.removeEventListener("pointercancel", up);
        main.classList.remove("resizing");
        const width = Number.parseInt(main.style.getPropertyValue("--pattern-width"), 10);
        try {
          if (width) localStorage.setItem(this.widthKey, String(width));
        } catch {
          // As above: a nicety.
        }
        window.dispatchEvent(new Event("resize"));
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
      grip.addEventListener("pointercancel", up);
    });
  }

  /**
   * Active, paused or frogged. Frogging frees the needles and yarn, so it
   * asks first; starting a frogged one again takes back what is still free.
   */
  private async changeStatus(status: ProjectStatus): Promise<void> {
    if (
      status === "frogged" &&
      !(await askYesNo(`Frog “${this.project.name}”? Its needles become free and its yarn returns to the stash; both stay listed on the project as a record.`, { title: "Frog project", okLabel: "Frog it" }))
    ) {
      this.renderSide();
      return;
    }
    try {
      this.project = await api.setProjectStatus(this.projectId, status);
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Project");
    }
    await this.refresh();
  }

  /** Saves the details as they stand on the page; false if that failed. */
  private async saveDetails(): Promise<boolean> {
    const value = (name: string) => this.root.querySelector<HTMLInputElement>(`.project-side [data-f="${name}"]`)?.value ?? "";
    const started = value("started");
    const finishedAt = value("finished");
    const input: ProjectInput = {
      // A project needs a name: one cleared keeps the name it had, so the
      // notes, dates and pattern saved with it are not held back, and the
      // field shows that name again once it is left.
      name: value("name").trim() || this.project.name,
      patternId: value("pattern") || null,
      notes: value("notes"),
      startedAt: started ? fromDateInput(started) : null,
      finishedAt: finishedAt ? fromDateInput(finishedAt) : null,
      toolIds: this.project.toolIds,
      yarns: this.project.yarns.map((y) => ({ id: y.id, yarnId: y.yarnId, lotId: y.lotId })),
    };
    if (!input.name) return false;
    try {
      this.project = await api.updateProject(this.projectId, input);
      return true;
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Project");
      return false;
    }
  }
}

function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

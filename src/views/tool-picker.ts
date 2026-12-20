import type { Tool } from "../api";
import {
  CABLE_SIZE_ORDER,
  cableLength,
  cableSizeLabel,
  describe,
  fitOnProject,
  isFree,
  KIND_ORDER,
  kindLabel,
  kindShort,
  lengthLabel,
  NO_PICKER_FILTER,
  pickerMatches,
  projectName,
  systemOf,
  systemShort,
  tipsFree,
  type PickerFilter,
} from "./tool-filter";
import { inSizes, rangesText, sourcesText, type NeedleSource } from "./needle-ideas";

/** One tool offered: which group it is in, and what is said beside it. */
interface Offer {
  tool: Tool;
  group: "free" | "elsewhere";
  note: string;
  /** Free and of a size looked for: listed first. */
  suggested: boolean;
}

/**
 * Choosing a project's needles and hooks: the ones on it, each with ✕, and
 * the rest to add from, searched and narrowed by kind, system, connector
 * size and cable length.
 *
 * The list offers free tools first, then the ones on another project, since a
 * needle often moves from one project to the next; choosing one of those
 * moves it. Each is a button, so the arrow keys only move between them and
 * nothing goes on the project until one is clicked or Enter is pressed on it.
 *
 * What is typed and chosen stays while the project's tools change, so adding
 * several 4 mm pieces is one search.
 */
export class ToolPicker {
  private host: HTMLElement;
  private onAdd: (id: string) => void;
  private onRemove: (id: string) => void;
  /** Interchangeable tips on it: the pair (""), or one tip ("one"). */
  private onTip: (id: string, tip: "" | "one") => void;
  private filter: PickerFilter = { ...NO_PICKER_FILTER };
  private offers: Offer[] = [];
  /** The sizes looked for, from the pattern and the yarn; none, nothing is put first. */
  private sources: NeedleSource[] = [];

  constructor(host: HTMLElement, onAdd: (id: string) => void, onRemove: (id: string) => void, onTip: (id: string, tip: "" | "one") => void = () => {}) {
    this.host = host;
    this.onAdd = onAdd;
    this.onRemove = onRemove;
    this.onTip = onTip;
    host.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
      if (!btn || !host.contains(btn)) return;
      const act = btn.dataset.act;
      if (act === "tool-free") {
        e.preventDefault();
        this.onRemove(btn.dataset.id!);
      }
      if (act === "tool-use") {
        e.preventDefault();
        this.onAdd(btn.dataset.id!);
        // Back to the search, for the next piece.
        this.find()?.focus();
      }
      const chipKey = CHIP_ROWS.find((r) => r.act === act)?.key;
      if (chipKey) {
        e.preventDefault();
        this.filter[chipKey] = btn.dataset.value ?? "";
        this.paintOptions();
      }
      if (act === "tool-clear") {
        e.preventDefault();
        this.filter = { ...NO_PICKER_FILTER };
        const find = this.find();
        if (find) find.value = "";
        this.paintOptions();
        find?.focus();
      }
    });
    host.addEventListener("input", (e) => {
      const input = e.target as HTMLInputElement;
      if (input.dataset.el !== "tool-find") return;
      this.filter.search = input.value;
      this.paintOptions();
    });
    host.addEventListener("change", (e) => {
      const select = e.target as HTMLSelectElement;
      if (select.dataset.tip !== undefined) this.onTip(select.dataset.tip, select.value as "" | "one");
    });
    host.addEventListener("keydown", (e) => this.onKey(e));
  }

  /** The sizes to look for; the caller renders again after. */
  suggest(sources: NeedleSource[]): void {
    this.sources = sources;
  }

  private find(): HTMLInputElement | null {
    return this.host.querySelector<HTMLInputElement>('[data-el="tool-find"]');
  }

  private shownButtons(): HTMLButtonElement[] {
    return [...this.host.querySelectorAll<HTMLButtonElement>('[data-el="tool-options"] [data-act="tool-use"]')];
  }

  /** Down from the search into the list, and up and down it; Enter in the search takes the only match. */
  private onKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement;
    const buttons = this.shownButtons();
    if (target.dataset.el === "tool-find") {
      if (e.key === "ArrowDown" && buttons.length) {
        e.preventDefault();
        buttons[0].focus();
      }
      if (e.key === "Enter") {
        // Never the form's own Enter: a search is not a save.
        e.preventDefault();
        e.stopPropagation();
        if (buttons.length === 1) buttons[0].click();
        else buttons[0]?.focus();
      }
      return;
    }
    const at = buttons.indexOf(target as HTMLButtonElement);
    if (at < 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = at + (e.key === "ArrowDown" ? 1 : -1);
      if (next < 0) this.find()?.focus();
      else buttons[Math.min(next, buttons.length - 1)].focus();
    }
    if (e.key === "Enter") e.stopPropagation();
  }

  /**
   * `chosen` are the tools on this project. The rest are offered as free or as
   * on another project by their own `patternId` and `project`, so a caller
   * that has not saved yet passes copies showing what they will be.
   */
  render(tools: Tool[], chosen: Set<string>, emptyHint: string, tips: Map<string, string> = new Map()): void {
    const hadFocus = this.host.contains(document.activeElement) && (document.activeElement as HTMLElement).dataset.el === "tool-find";
    const mine = tools.filter((t) => chosen.has(t.id));
    // Tips the project's cable does not take, or a cable its tips do not, are not offered.
    const others = tools.filter((t) => !chosen.has(t.id));
    // An adapter the project has, or one there is, joins tips and a cable of two sizes.
    const adapters = tools.filter((t) => t.kind === "adapter");
    const fit = new Map(others.map((t) => [t.id, fitOnProject(t, mine, adapters)]));
    const rest = others.filter((t) => fit.get(t.id)!.fits);
    const unfit = others.filter((t) => !fit.get(t.id)!.fits);
    const unfitHint = unfit.length
      ? `<p class="hint" data-el="tool-unfit">${unfit.length} ${unfit.length === 1 ? `${kindLabel(unfit[0].kind).toLowerCase()} that does` : "that do"} not fit the project's needles ${unfit.length === 1 ? "is" : "are"} not listed: ${escapeHtml(
          [...new Set(unfit.map((t) => describe(t)))].slice(0, 3).join("; "),
        )}${unfit.length > 3 ? "…" : ""}.</p>`
      : "";
    const noteOf = (t: Tool, where: string): string => {
      // Said when it only fits through an adapter, and whether that is on it yet.
      const via = fit.get(t.id)?.via;
      const through = via ? `with the ${describe(via).replace(/^Adapter/, "adapter")}${chosen.has(via.id) ? "" : " (add it too)"}` : "";
      // A pair with one tip on another project: the other is free.
      const half = t.kind === "tips" && tipsFree(t) === 1 ? `one tip free, the other in use on ${t.uses.find((u) => u.projectId)?.projectName ?? "a project"}` : "";
      return [where, half, through].filter(Boolean).join("; ");
    };
    // By kind, then smallest first, as a needle case is laid out; cables by length.
    // A cable by its connector size, then its length.
    const at = (list: string[], v: string) => (list.indexOf(v) + list.length + 1) % (list.length + 1);
    const bySize = (a: Tool, b: Tool) =>
      at(KIND_ORDER, a.kind) - at(KIND_ORDER, b.kind) ||
      a.sizeMm - b.sizeMm ||
      at(CABLE_SIZE_ORDER, a.cableSize) - at(CABLE_SIZE_ORDER, b.cableSize) ||
      a.cableCm - b.cableCm ||
      a.lengthCm - b.lengthCm ||
      describe(a).localeCompare(describe(b));
    this.offers = [
      ...rest.filter(isFree).sort(bySize).map((t): Offer => ({ tool: t, group: "free", note: noteOf(t, ""), suggested: inSizes(t, this.sources) })),
      ...rest
        .filter((t) => !isFree(t))
        .sort(bySize)
        .map((t): Offer => ({ tool: t, group: "elsewhere", note: noteOf(t, `on ${projectName(t)}`), suggested: false })),
    ];
    // The sizes looked for, and when none of them is free, that said.
    const sizesHint = this.sources.length
      ? `<p class="hint needle-ideas" data-el="needle-ideas">${escapeHtml(sourcesText(this.sources))}${
          this.offers.some((o) => o.suggested) ? "" : `<br /><span data-el="needle-none">No free needles in ${escapeHtml(this.sources.length === 1 ? rangesText(this.sources[0].ranges) : "these sizes")}.</span>`
        }</p>`
      : "";
    // A kind or system chosen before and no longer offered: everything again.
    for (const row of CHIP_ROWS) if (this.filter[row.key] && !row.values(rest).includes(this.filter[row.key])) this.filter[row.key] = "";

    this.host.innerHTML = `
      ${
        mine.length
          ? `<ul class="tool-list">${mine
              .map(
                (t) => `
                <li>
                  <span>${escapeHtml(describe(t))}</span>
                  ${
                    t.kind === "tips"
                      ? `<select data-tip="${t.id}" aria-label="Both tips, or one" title="Both tips, or only one (the other stays free for another project)">
                          ${(["", "one"] as const).map((v) => `<option value="${v}" ${(tips.get(t.id) ?? "") === v ? "selected" : ""}>${v ? "One tip" : "Both tips"}</option>`).join("")}
                        </select>`
                      : ""
                  }
                  <button type="button" class="ghost" data-act="tool-free" data-id="${t.id}"
                    title="Remove from this project; it becomes free">✕</button>
                </li>`,
              )
              .join("")}</ul>`
          : `<p class="hint">${emptyHint}</p>`
      }
      ${sizesHint}
      ${
        rest.length
          ? `<div class="tool-add tool-pick" data-el="tool-add">
              <input type="search" class="tool-find" data-el="tool-find" value="${escapeHtml(this.filter.search)}"
                placeholder="Search: 4 mm, 80 cm, brand…" aria-label="Search the needles and hooks to add" autocomplete="off" />
              ${CHIP_ROWS.map((r) => `<div class="tool-chips" data-el="${r.act}s"></div>`).join("")}
              <div class="tool-options" data-el="tool-options"></div>
            </div>`
          : `<p class="hint">${tools.length ? (unfit.length ? "Nothing else fits the needles on this project." : "Every needle and hook is already on this project.") : "Needles and hooks are added in the Needles &amp; hooks tab."}</p>`
      }
      ${unfitHint}
    `;
    this.paintOptions();
    if (hadFocus) {
      const find = this.find();
      find?.focus();
      find?.setSelectionRange(find.value.length, find.value.length);
    }
  }

  /** The choices and the list, for what is typed and chosen now; the search field is left as it is. */
  private paintOptions(): void {
    const list = this.host.querySelector<HTMLElement>('[data-el="tool-options"]');
    if (!list) return;
    const offered = this.offers.map((o) => o.tool);
    const chips = (act: string, label: string, values: string[], chosen: string, name: (v: string) => string) =>
      `<span class="tool-chips-label">${label}</span>${["", ...values]
        .map(
          (v) =>
            `<button type="button" class="tag tool-chip${v === chosen ? " on" : ""}" data-act="${act}" data-value="${escapeHtml(v)}" aria-pressed="${v === chosen}">${escapeHtml(v ? name(v) : "All")}</button>`,
        )
        .join("")}`;
    // Each row only when it would narrow: two or more values, or one that some tools lack.
    for (const row of CHIP_ROWS) {
      const el = this.host.querySelector<HTMLElement>(`[data-el="${row.act}s"]`)!;
      const values = row.values(offered);
      const lacking = offered.some((t) => !row.values([t]).length);
      const show = values.length > 1 || (values.length === 1 && lacking);
      el.hidden = !show;
      el.innerHTML = show ? chips(row.act, row.label, values, this.filter[row.key], row.name) : "";
    }

    const shown = this.offers.filter((o) => pickerMatches(o.tool, this.filter));
    const section = (group: Offer["group"], head: string, suggested = false) => {
      const items = shown.filter((o) => o.group === group && (group !== "free" || o.suggested === suggested));
      if (!items.length) return "";
      return `<p class="tool-options-head">${head}</p>${items
        .map(
          (o) => `<button type="button" class="tool-option" data-act="tool-use" data-id="${o.tool.id}" data-group="${group}"${o.suggested ? ` data-suggested=""` : ""}
            title="Use on this project${group === "elsewhere" ? "; it moves here" : ""}">
            <span>${escapeHtml(describe(o.tool))}</span>${o.note ? `<small>${escapeHtml(o.note)}</small>` : ""}</button>`,
        )
        .join("")}`;
    };
    const narrowed = !!this.filter.search.trim() || CHIP_ROWS.some((r) => this.filter[r.key]);
    list.innerHTML = shown.length
      ? `${section("free", "Free in these sizes", true)}${section("free", shown.some((o) => o.suggested) ? "Free, other sizes" : "Free")}${section("elsewhere", "On another project — moves it here")}`
      : `<p class="hint">Nothing matches.</p>`;
    this.host.querySelector('[data-el="tool-count"]')?.remove();
    if (narrowed)
      list.insertAdjacentHTML(
        "afterend",
        `<p class="hint tool-count" data-el="tool-count">${shown.length} of ${this.offers.length} shown · <button type="button" class="link" data-act="tool-clear">Show all</button></p>`,
      );
  }
}

/** The rows of choices under the search: what each narrows by, the values the tools offered have, and how each is named. */
const CHIP_ROWS: { act: string; key: Exclude<keyof PickerFilter, "search">; label: string; values: (tools: Tool[]) => string[]; name: (v: string) => string }[] = [
  { act: "tool-kind", key: "kind", label: "Kind", values: (tools) => KIND_ORDER.filter((k) => tools.some((t) => t.kind === k)), name: kindShort },
  {
    act: "tool-system",
    key: "system",
    label: "System",
    values: (tools) => [...new Set(tools.map(systemOf).filter(Boolean))].sort((a, b) => systemShort(a).localeCompare(systemShort(b))),
    name: systemShort,
  },
  { act: "tool-connector", key: "cableSize", label: "Connector", values: (tools) => CABLE_SIZE_ORDER.filter((c) => tools.some((t) => t.cableSize === c)), name: cableSizeLabel },
  {
    act: "tool-length",
    key: "length",
    label: "Cable",
    values: (tools) =>
      [...new Set(tools.map(cableLength).filter((cm) => cm > 0))].sort((a, b) => a - b).map((cm) => String(Math.round(cm * 100) / 100)),
    name: lengthLabel,
  },
];

function escapeHtml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

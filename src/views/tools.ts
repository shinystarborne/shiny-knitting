import { api, type Tool, type ToolSet } from "../api";
import { askYesNo, say } from "../dialogs";
import { closestEl } from "../dom";
import { showNotice } from "../notice";
import {
  describe,
  filterTools,
  groupTools,
  headline,
  isFiltering,
  isFree,
  kindLabel,
  materialLabel,
  measurements,
  projectName,
  tipLabel,
  tipsFree,
  toolFacets,
  type Facet,
  type GroupBy,
  type ToolFilter,
  type ToolGroup,
} from "./tool-filter";
import { paintLazily } from "./lazy";
import { money, toolsCost } from "./money";

type Group = "use" | "kind" | "size" | "material" | "cableSize" | "length" | "connector" | "brand";

/** The filter groups down the side, in the order they are shown. */
const GROUPS: { key: Group; title: string }[] = [
  { key: "use", title: "Availability" },
  { key: "kind", title: "Kind" },
  { key: "size", title: "Size" },
  { key: "material", title: "Material" },
  { key: "cableSize", title: "Cable size" },
  { key: "length", title: "Cable length" },
  { key: "connector", title: "System" },
  { key: "brand", title: "Brand" },
];

/** How the cards are grouped, and which groups are folded, kept between visits. */
const GROUP_BY_KEY = "tools:group-by";
const FOLDED_KEY = "tools:folded";

function readGroupBy(): GroupBy {
  try {
    const v = localStorage.getItem(GROUP_BY_KEY);
    return v === "system" || v === "none" ? v : "kind";
  } catch {
    return "kind";
  }
}

function readFolded(): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

/**
 * The needles and hooks screen: everything in the box, what each one is on,
 * and which are free.
 *
 * Laid out as the library and the stash are -- header, filters down the side,
 * a grid of cards -- with smaller cards, since a needle has no cover to show.
 * The cards are grouped by kind or by system, each group folding away under
 * its heading, or shown all in one grid.
 */
export class ToolsView {
  private screen: HTMLElement;
  private root!: HTMLElement;
  private tools: Tool[] = [];
  private sets: ToolSet[] = [];
  private currency = "EUR";
  private filter: ToolFilter = {};
  private groupBy: GroupBy = readGroupBy();
  private folded: Set<string> = readFolded();
  private results!: HTMLElement;
  private searchBox!: HTMLInputElement;

  constructor(screen: HTMLElement) {
    this.screen = screen;
  }

  async mount(): Promise<void> {
    this.root = document.createElement("div");
    this.root.className = "library tools";
    this.root.innerHTML = `
      <header class="lib-bar">
        <div class="lib-title"><h1>Needles &amp; hooks</h1><span class="stash-total" data-el="total"></span></div>
        <div class="lib-actions">
          <input class="search" type="search" placeholder="Search size, brand, project..." />
          <label class="tool-group-by" title="Group the cards by kind or by system, or show them all in one grid">Group
            <select data-el="group-by">
              <option value="kind" ${this.groupBy === "kind" ? "selected" : ""}>By kind</option>
              <option value="system" ${this.groupBy === "system" ? "selected" : ""}>By system</option>
              <option value="none" ${this.groupBy === "none" ? "selected" : ""}>None</option>
            </select></label>
          <button data-act="sets" class="ghost" title="Needles and hooks bought together, for one price">Sets</button>
          <button data-act="add" class="primary">+ Add needle or hook</button>
        </div>
      </header>

      <div class="lib-body">
        <aside class="filters">
          ${GROUPS.map(
            (g) => `
              <div class="filter-group" data-group="${g.key}">
                <h4>${g.title}</h4>
                <div class="facet-list weight-scale"></div>
              </div>`,
          ).join("")}
          <button class="ghost clear-filters" data-act="clear">Clear filters</button>
        </aside>

        <main class="results tool-results"></main>
      </div>
    `;
    this.screen.appendChild(this.root);

    this.results = this.root.querySelector(".results")!;
    this.searchBox = this.root.querySelector(".search")!;

    this.searchBox.addEventListener("input", () => {
      this.filter.search = this.searchBox.value || undefined;
      this.paint();
    });
    this.root.addEventListener("change", (e) => {
      const input = e.target as HTMLInputElement;
      if (input.dataset.el === "group-by") {
        this.groupBy = input.value === "system" || input.value === "none" ? input.value : "kind";
        try {
          localStorage.setItem(GROUP_BY_KEY, this.groupBy);
        } catch {
          // Not kept: grouped so until the tab is left.
        }
        this.paint();
        return;
      }
      const group = input.dataset.filter as Group | undefined;
      if (!group) return;
      const ticked = [...this.root.querySelectorAll<HTMLInputElement>(`input[data-filter="${group}"]:checked`)].map(
        (i) => i.value,
      );
      (this.filter as Record<string, unknown>)[group] = ticked.length ? ticked : undefined;
      this.paint();
    });
    this.root.addEventListener("click", (e) => void this.onClick(e));

    await this.reload();
  }

  private async reload(): Promise<void> {
    [this.tools, this.sets, this.currency] = await Promise.all([
      // Unread, the tab still opens, with what it had, and says so.
      api.listTools().catch(() => {
        showNotice("The needles and hooks could not be read just now.");
        return this.tools;
      }),
      api.listToolSets().catch(() => [] as ToolSet[]),
      api.getCurrency().catch(() => "EUR"),
    ]);
    this.renderTotal();
    this.renderFacets();
    this.paint();
  }

  /** What all the needles and hooks cost: each alone, and each set once. */
  private renderTotal(): void {
    const el = this.root.querySelector<HTMLElement>('[data-el="total"]');
    if (!el) return;
    const cost = toolsCost(this.tools, this.sets);
    const count = this.tools.length === 1 ? "1 needle or hook" : `${this.tools.length} needles &amp; hooks`;
    const said = cost.total || !cost.unpriced ? ` · cost ${money(cost.total, this.currency)}` : "";
    const missing = cost.unpriced && cost.total ? ` (${cost.unpriced} without a price)` : "";
    el.innerHTML = this.tools.length ? `${count}${said}${missing}` : "";
    el.title = "Single needles at their own price, plus each set once at the set price";
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const btn = closestEl(e.target, "button[data-act]");
    if (btn) {
      const act = btn.dataset.act;
      if (act === "add") this.root.dispatchEvent(new CustomEvent("add-tool", { bubbles: true }));
      if (act === "sets") this.root.dispatchEvent(new CustomEvent("open-tool-sets", { bubbles: true }));
      if (act === "clear") {
        this.filter = {};
        this.searchBox.value = "";
        this.root.querySelectorAll<HTMLInputElement>("input[data-filter]").forEach((i) => (i.checked = false));
        this.paint();
      }
      if (act === "fold") this.fold(btn.dataset.key!);
      if (act === "free") await this.free(btn.dataset.id!);
      if (act === "remove") await this.remove(btn.dataset.id!);
      if (act === "open-project") {
        this.root.dispatchEvent(new CustomEvent("open-project-page", { bubbles: true, detail: btn.dataset.project }));
      }
      return;
    }
    const card = closestEl(e.target, "[data-open]");
    if (card) {
      const tool = this.tools.find((t) => t.id === card.dataset.open);
      if (tool) this.root.dispatchEvent(new CustomEvent("edit-tool", { bubbles: true, detail: tool }));
    }
  }

  // ---------- filters ----------

  private renderFacets(): void {
    const facets = toolFacets(this.tools);
    for (const g of GROUPS) {
      const holder = this.root.querySelector(`[data-group="${g.key}"]`) as HTMLElement;
      const list = facets[g.key];
      // Sizes and brands only exist once something is owned in them.
      holder.hidden = !list.length;
      const ticked = new Set((this.filter[g.key] as string[] | undefined) ?? []);
      holder.querySelector(".facet-list")!.innerHTML = list.map((f) => facetHtml(g.key, f, ticked.has(f.key))).join("");
    }
  }

  // ---------- cards ----------

  private paint(): void {
    const shown = filterTools(this.tools, this.filter);
    if (!shown.length) {
      const filtering = isFiltering(this.filter) && this.tools.length > 0;
      this.results.innerHTML = `
        <div class="empty">
          <h2>${filtering ? "Nothing matches those filters" : "No needles or hooks yet"}</h2>
          <p>${filtering ? "Try removing a filter." : "Add the needles and hooks on hand to see at a glance which are free."}</p>
        </div>`;
      return;
    }
    const groups = groupTools(shown, this.groupBy);
    if (this.groupBy === "none") {
      this.results.innerHTML = `<div class="tool-grid"></div>`;
      paintLazily(this.results.firstElementChild as HTMLElement, groups[0].tools, (t) => cardHtml(t, this.currency));
      return;
    }
    this.results.innerHTML = groups.map((g) => groupHtml(g, this.folded.has(g.key))).join("");
    for (const g of groups) {
      if (this.folded.has(g.key)) continue;
      const grid = this.results.querySelector<HTMLElement>(`.tool-grid[data-key="${g.key}"]`);
      if (grid) paintLazily(grid, g.tools, (t) => cardHtml(t, this.currency));
    }
  }

  /** Folds a group away under its heading, or opens it again; remembered. */
  private fold(key: string): void {
    if (this.folded.has(key)) this.folded.delete(key);
    else this.folded.add(key);
    try {
      localStorage.setItem(FOLDED_KEY, JSON.stringify([...this.folded]));
    } catch {
      // Not kept: folded until the tab is left.
    }
    const scroll = this.results.scrollTop;
    this.paint();
    this.results.scrollTop = scroll;
    this.results.querySelector<HTMLElement>(`[data-act="fold"][data-key="${key}"]`)?.focus();
  }

  /** Frees a tool from its project, from the card, without opening the form. */
  private async free(id: string): Promise<void> {
    try {
      const updated = await api.setToolProject(id, null);
      this.tools = this.tools.map((t) => (t.id === id ? updated : t));
    } catch (e) {
      await say(e instanceof Error ? e.message : String(e), "Needles & hooks");
      return;
    }
    this.renderFacets();
    this.paint();
  }

  private async remove(id: string): Promise<void> {
    const tool = this.tools.find((t) => t.id === id);
    if (!tool) return;
    if (
      !(await askYesNo(`Remove the ${describe(tool)}?\n\nThis cannot be undone.`, {
        title: "Remove needle or hook",
        okLabel: "Remove",
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api.deleteTool(id);
    } catch (err) {
      return void (await say(err instanceof Error ? err.message : String(err), "Remove needle or hook"));
    }
    await this.reload();
  }
}

/** A group's heading, which folds it, with how many it holds and how many are free; then its grid. */
function groupHtml(g: ToolGroup, folded: boolean): string {
  const free = g.free === g.tools.length ? "all free" : g.free ? `${g.free} free` : "none free";
  return `
    <section class="tool-group${folded ? " folded" : ""}">
      <button class="tool-group-head" data-act="fold" data-key="${escapeHtml(g.key)}" aria-expanded="${!folded}"
        title="${folded ? "Show" : "Fold away"} ${escapeHtml(g.label.toLowerCase())}">
        <span class="tool-group-caret" aria-hidden="true">${folded ? "▸" : "▾"}</span>
        <span class="tool-group-name">${escapeHtml(g.label)}</span>
        <span class="tool-group-count">${g.tools.length} · ${free}</span>
      </button>
      ${folded ? "" : `<div class="tool-grid" data-key="${escapeHtml(g.key)}"></div>`}
    </section>`;
}

function facetHtml(group: Group, f: Facet, checked: boolean): string {
  return `
    <label class="check${f.count ? "" : " unused"}">
      <input type="checkbox" data-filter="${group}" value="${escapeHtml(f.key)}" ${checked ? "checked" : ""} />
      <span>${escapeHtml(f.label)}</span>
      <em>${f.count}</em>
    </label>`;
}

function cardHtml(t: Tool, currency: string): string {
  const free = isFree(t);
  const dims = measurements(t);
  const make = [t.brand, t.material ? materialLabel(t.material) : ""].filter(Boolean).join(" · ");
  // Every project it is on: a pair of tips can be on two, a tip each.
  const uses = t.uses?.length ? t.uses : t.projectId ? [{ projectId: t.projectId, projectName: projectName(t), tip: "" }] : [];
  const on = uses
    .map(
      (u) => `<span class="tool-use-one"><span class="tool-use-label">On</span>
       <button class="link tool-project" data-act="open-project" data-project="${escapeHtml(u.projectId)}"
         title="Open this project">${escapeHtml(u.projectName || "A project")}</button>${u.tip ? ` <span class="hint">${escapeHtml(tipLabel(u.tip))}</span>` : ""}</span>`,
    )
    .join("");
  const use = !uses.length ? `<span class="pill tool-free">Free</span>` : `${on}${t.kind === "tips" && tipsFree(t) === 1 ? `<span class="pill tool-free">One tip free</span>` : ""}`;
  return `
    <article class="tool-card${free ? " free" : " in-use"}" tabindex="0" data-open="${t.id}" title="${escapeHtml(t.notes)}">
      <div class="tool-head">
        <span class="tool-size">${escapeHtml(headline(t))}</span>
        <span class="tool-kind">${escapeHtml(kindLabel(t.kind))}</span>
      </div>
      <p class="tool-dims">${dims ? escapeHtml(dims) : "&nbsp;"}</p>
      <p class="tool-make">${make ? escapeHtml(make) : "No brand"}</p>
      ${
        t.setId
          ? `<p class="tool-set" title="Bought as part of a set; the set holds the price">In the set ${escapeHtml(t.setName ?? "")}</p>`
          : t.price != null
            ? `<p class="tool-set">${money(t.price, currency)}</p>`
            : ""
      }
      <div class="tool-use">${use}</div>
      <div class="card-tools-row">
        ${uses.length ? `<button class="card-remove tool-free-btn" data-act="free" data-id="${t.id}" title="Remove from ${uses.length > 1 ? "both projects" : "the project"}">Free</button>` : ""}
        <button class="card-remove" data-act="remove" data-id="${t.id}" title="Remove from Needles & hooks">Remove</button>
      </div>
    </article>`;
}

function escapeHtml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

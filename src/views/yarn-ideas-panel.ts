import type { Pattern, PatternYarn, Yarn } from "../api";
import { allOf, type ChosenYarn } from "./yarn-picker";
import { fitText, ideasFor, needOf, type Idea, type IdeaKind, type Need } from "./yarn-ideas";
import { grouped, per100gOf, weightLabel } from "./yarn-weight";

/** How many ideas of a kind are shown. */
const SHOWN = 4;

const KIND_LABEL: Record<IdeaKind, string> = {
  named: "The pattern's yarn",
  weight: "Same weight",
  held: "Held together",
  fluffy: "Fluffy",
};

/**
 * The project form's ideas from the pattern: under Yarn, for each yarn the
 * pattern calls for, stash yarns that would do, each with Use. The size
 * chosen here picks the amounts (and is the project's size once saved); the
 * metres can be typed when the pattern's are not known or not wanted.
 */
export class YarnIdeasPanel {
  private host: HTMLElement;
  private onUse: (picks: ChosenYarn[]) => void;
  private pattern: Pattern | null = null;
  private stash: Yarn[] = [];
  private chosen = new Set<string>();
  private sizeIndex: number | null = null;
  /** Metres typed, by the pattern yarn's place. */
  private typed = new Map<number, number>();
  /** The ideas as last shown, by the pattern yarn's place: what Use takes. */
  private shown: Idea[][] = [];

  constructor(host: HTMLElement, onUse: (picks: ChosenYarn[]) => void) {
    this.host = host;
    this.onUse = onUse;
    host.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act="idea-use"]');
      if (!btn || !host.contains(btn)) return;
      e.preventDefault();
      const idea = this.shown[Number(btn.dataset.group)]?.[Number(btn.dataset.idea)];
      if (idea) this.onUse(idea.parts.map((p) => pick(p.yarn, p.grams)));
    });
    host.addEventListener("change", (e) => {
      const el = e.target as HTMLInputElement | HTMLSelectElement;
      if (el.dataset.el === "idea-size") {
        this.sizeIndex = el.value === "" ? null : Number(el.value);
        this.typed.clear();
        this.paint();
      }
      if (el.dataset.el === "idea-need") {
        const n = Number(el.value.trim().replace(",", "."));
        if (Number.isFinite(n) && n > 0) this.typed.set(Number(el.dataset.group), Math.round(n));
        else this.typed.delete(Number(el.dataset.group));
        this.paint(el.dataset.group);
      }
    });
  }

  /**
   * Shows the ideas for a pattern (none for no pattern), the size starting
   * as the project's own when it is one of the pattern's, else the size the
   * pattern is read in.
   */
  setPattern(pattern: Pattern | null, projectSize = ""): void {
    this.pattern = pattern;
    this.typed.clear();
    const sizes = pattern?.yarnNeeds?.sizes ?? [];
    const own = sizes.findIndex((s) => s.trim().toLowerCase() === projectSize.trim().toLowerCase());
    const read = pattern?.sizeIndex ?? null;
    this.sizeIndex = own >= 0 ? own : read !== null && read < sizes.length ? read : null;
    this.paint();
  }

  /** The stash and the yarns already on the project, which are not suggested again. */
  update(stash: Yarn[], chosen: ChosenYarn[]): void {
    this.stash = stash;
    this.chosen = new Set(chosen.map((c) => c.yarnId));
    this.paint();
  }

  /** The size chosen, as the pattern writes it; null when none is. */
  size(): string | null {
    const sizes = this.pattern?.yarnNeeds?.sizes ?? [];
    return this.sizeIndex !== null && sizes.length > 1 ? (sizes[this.sizeIndex] ?? null) : null;
  }

  /** The pattern's yarns, or its weight alone when the model has not read its yarns. */
  private wants(): PatternYarn[] {
    const p = this.pattern;
    if (!p) return [];
    if (p.yarnNeeds?.yarns.length) return p.yarnNeeds.yarns;
    if (!p.yarnWeightFamily) return [];
    return [{ name: "", weight: p.yarnWeight, weightFamily: p.yarnWeightFamily, metresPerBall: 0, gramsPerBall: 0, halo: false, metres: [], grams: [] }];
  }

  /** Repaints; `keep` is the group whose metres box is being typed in, so its focus is kept. */
  private paint(keep?: string): void {
    const wants = this.wants();
    this.shown = [];
    if (!wants.length || !this.stash.length) {
      this.host.hidden = true;
      this.host.innerHTML = "";
      return;
    }
    this.host.hidden = false;
    const sizes = this.pattern?.yarnNeeds?.sizes ?? [];
    const sizeSelect =
      sizes.length > 1
        ? `<label class="yarn-ideas-size">Size
            <select data-el="idea-size" aria-label="The size knitted">
              <option value="">Choose…</option>
              ${sizes.map((s, i) => `<option value="${i}" ${i === this.sizeIndex ? "selected" : ""}>${esc(s)}</option>`).join("")}
            </select></label>`
        : "";
    const groups = wants.map((py, g) => this.groupHtml(py, g, sizes)).join("");
    this.host.innerHTML = `
      <div class="yarn-ideas-head"><strong>From the stash for this pattern</strong>${sizeSelect}</div>
      ${groups}`;
    if (keep !== undefined) {
      const box = this.host.querySelector<HTMLInputElement>(`[data-el="idea-need"][data-group="${keep}"]`);
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    }
  }

  private groupHtml(py: PatternYarn, g: number, sizes: string[]): string {
    const read = needOf(py, sizes, this.sizeIndex);
    const typed = this.typed.get(g);
    const need: Need | null = typed ? { metres: typed, grams: 0 } : read;
    const all = ideasFor(py, need, this.stash, this.chosen);
    const ideas = (["named", "fluffy", "weight", "held"] as IdeaKind[]).flatMap((k) => all[k].slice(0, SHOWN));
    this.shown[g] = ideas;
    const weight = weightLabel(py.weightFamily) || py.weight;
    const title = [py.name || (weight ? `${weight} yarn` : "The pattern's yarn"), py.name ? weight : "", py.halo ? "fluffy" : ""].filter(Boolean).join(" · ");
    const grams = !typed && read && !read.metres && read.grams ? ` <em class="hint">${grouped(read.grams)} g</em>` : "";
    const ask = sizes.length > 1 && this.sizeIndex === null && !typed && py.metres.length ? `<em class="hint">a size gives the amount</em>` : "";
    const list = ideas.length
      ? `<ul class="yarn-ideas-list">${ideas.map((i, n) => this.ideaHtml(i, g, n)).join("")}</ul>`
      : `<p class="hint">Nothing in the stash for it.</p>`;
    return `
      <section class="yarn-ideas-group">
        <div class="yarn-ideas-want">
          <span class="yarn-ideas-name">${esc(title)}</span>
          <label class="yarn-ideas-need">Needs
            <input data-el="idea-need" data-group="${g}" inputmode="numeric" value="${typed ?? (read?.metres || "")}" placeholder="?" aria-label="Metres needed" /> m</label>${grams}${ask}
        </div>
        ${list}
      </section>`;
  }

  private ideaHtml(i: Idea, g: number, n: number): string {
    const parts = i.parts
      .map((p) => {
        const y = p.yarn;
        const name = `${y.brand ? `${y.brand} ` : ""}${y.name}${y.colourway ? ` · ${y.colourway}` : ""}`;
        const strands = p.strands > 1 ? `, ${p.strands} strands` : "";
        const has = y.metresLeft > 0 ? `${grouped(y.metresLeft)} m` : y.gramsLeft > 0 ? `${grouped(y.gramsLeft)} g` : "";
        return `${name}${strands}${has ? ` (${has})` : ""}`;
      })
      .join(" + ");
    const held = i.kind === "held" ? ` <em class="hint">≈ ${grouped(heldWeight(i))} m/100 g</em>` : "";
    const fit = fitText(i);
    const also = [...new Set(i.parts.flatMap((p) => p.yarn.projects))];
    return `
      <li class="yarn-idea">
        <span class="yarn-idea-kind">${KIND_LABEL[i.kind]}</span>
        <span class="yarn-idea-what">${esc(parts)}${held}${also.length ? ` <em class="hint">also on ${esc(also.join(", "))}</em>` : ""}</span>
        ${fit ? `<span class="yarn-idea-fit ${i.enough ? "ok" : "short"}">${esc(fit)}</span>` : "<span></span>"}
        <button type="button" class="ghost" data-act="idea-use" data-group="${g}" data-idea="${n}" title="Put it on this project">Use</button>
      </li>`;
  }
}

/** The weight strands held together knit as. */
function heldWeight(i: Idea): number {
  return Math.round(1 / i.parts.reduce((s, p) => s + p.strands / per100gOf(p.yarn), 0));
}

/**
 * A stash yarn as chosen from an idea: its lot (the only one, else the one
 * holding the most), and what it is planned to take: the grams needed, or
 * all of the lot when that is less.
 */
export function pick(yarn: Yarn, grams: number | null): ChosenYarn {
  const lot = [...yarn.lots].sort((a, b) => allOf(yarn, b) - allOf(yarn, a))[0] ?? null;
  const has = allOf(yarn, lot);
  const planned = grams && grams > 0 ? (has > 0 ? Math.min(grams, has) : grams) : null;
  return { yarnId: yarn.id, lotId: lot?.id ?? null, plannedGrams: planned };
}

function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

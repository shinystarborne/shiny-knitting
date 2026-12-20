import type { PatternYarn, Yarn, YarnNeeds } from "../api";
import { grouped, per100gOf, WEIGHTS, weightLabel } from "./yarn-weight";

/**
 * Yarn from the stash for a pattern: what the pattern calls for (read by the
 * model: each yarn, its weight, how much each size takes) against what the
 * stash holds. Pure, so the harness checks it directly.
 *
 * Ideas, never a choice: the pattern's own yarn when the stash has it, yarns
 * of the same weight, yarns held together to make that weight (strands add
 * up as 1 / (1/a + 1/b) in metres per 100 g: two fingering at 400 knit as
 * one at 200), and for a fluffy strand (kid mohair and the like), the stash's
 * fluffy yarns, the one place a fibre is matched. Each says whether there is
 * enough, or how much is short.
 */

/** How much a pattern yarn takes in one size; 0 where not known. */
export interface Need {
  metres: number;
  grams: number;
}

/** The most strands a yarn is suggested held together. */
export const MAX_STRANDS = 5;

/** Words that make a yarn fluffy, as `ai::yarn_needs::HALO_WORDS`. */
const HALO_WORDS = ["mohair", "kid silk", "kid-silk", "kidsilk", "brushed", "suri", "angora", "fluff"];

/** A fluffy stash yarn, with a halo: by its fibres, or by its name. */
export function isFluffy(y: Pick<Yarn, "name" | "brand" | "fibres">): boolean {
  const text = [y.name, y.brand, ...(y.fibres ?? []).map((f) => f.name)].join(" ").toLowerCase();
  return HALO_WORDS.some((w) => text.includes(w));
}

/**
 * What a pattern yarn takes in the size at `index`: a pattern of one size
 * (or every size the same) needs no size chosen; otherwise null until one is.
 * Null too when nothing is said for it.
 */
export function needOf(py: PatternYarn, sizes: string[], index: number | null): Need | null {
  const count = Math.max(1, sizes.length);
  const same = (list: number[]) => list.every((n) => n === list[0]);
  const i = index !== null && index < count ? index : count === 1 || (same(py.metres) && same(py.grams)) ? 0 : null;
  if (i === null) return null;
  const need = { metres: py.metres[i] ?? 0, grams: py.grams[i] ?? 0 };
  return need.metres > 0 || need.grams > 0 ? need : null;
}

/** "Drops Alpaca, fingering: S 800 m · M 900 m", a line a yarn, for the review panel and the pattern's details. */
export function needsText(needs: YarnNeeds | undefined): string {
  if (!needs?.yarns.length) return "";
  return needs.yarns
    .map((y) => {
      const weight = weightLabel(y.weightFamily) || y.weight;
      const head = `${y.name || "Yarn"}${weight ? `, ${weight}` : ""}${y.halo ? " (fluffy)" : ""}`;
      const amount = (i: number) => (y.metres[i] ? `${grouped(y.metres[i])} m` : y.grams[i] ? `${grouped(y.grams[i])} g` : "");
      const amounts = needs.sizes.length
        ? needs.sizes.map((s, i) => (amount(i) ? `${s} ${amount(i)}` : "")).filter(Boolean).join(" · ")
        : amount(0);
      return amounts ? `${head}: ${amounts}` : head;
    })
    .join("\n");
}

/** One stash yarn in an idea: how many strands of it, what that takes of it, and whether there is enough. */
export interface Part {
  yarn: Yarn;
  strands: number;
  /** What it takes of this yarn, in metres; 0 when not known. */
  metres: number;
  /** And in grams, by its ball band; null when not known. */
  grams: number | null;
  /** Null when there is nothing to compare: no amount known, or no metres for the yarn. */
  enough: boolean | null;
  /** How much is short, in `unit`. */
  short: number;
  unit: "m" | "g";
}

export type IdeaKind = "named" | "weight" | "held" | "fluffy";

export interface Idea {
  kind: IdeaKind;
  parts: Part[];
  /** Enough of every part; null when not known. */
  enough: boolean | null;
}

/** One stash yarn held `strands` together against a need. */
export function partFor(yarn: Yarn, strands: number, need: Need | null): Part {
  const byBand = (m: number) => (yarn.metresPerBall > 0 && yarn.gramsPerBall > 0 ? Math.ceil((m / yarn.metresPerBall) * yarn.gramsPerBall) : null);
  if (need && need.metres > 0 && yarn.metresLeft > 0) {
    const metres = Math.ceil(need.metres * strands);
    const short = Math.max(0, metres - yarn.metresLeft);
    return { yarn, strands, metres, grams: byBand(metres), enough: short === 0, short: Math.ceil(short), unit: "m" };
  }
  // Grams alone say something only of a yarn of the same weight, one strand.
  if (need && need.grams > 0 && strands === 1 && yarn.gramsLeft > 0) {
    const short = Math.max(0, need.grams - yarn.gramsLeft);
    return { yarn, strands, metres: 0, grams: Math.ceil(need.grams), enough: short === 0, short: Math.ceil(short), unit: "g" };
  }
  return { yarn, strands, metres: 0, grams: null, enough: null, short: 0, unit: "m" };
}

function idea(kind: IdeaKind, parts: Part[]): Idea {
  const known = parts.every((p) => p.enough !== null);
  return { kind, parts, enough: known ? parts.every((p) => p.enough) : null };
}

/** Enough first (the least to spare first, so leftovers go first), then not known, then the least short first. */
function byFit(a: Idea, b: Idea): number {
  const rank = (i: Idea) => (i.enough === true ? 0 : i.enough === null ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  const spare = (i: Idea) => i.parts.reduce((s, p) => s + (p.unit === "m" ? p.yarn.metresLeft - p.metres : p.yarn.gramsLeft - (p.grams ?? 0)), 0);
  if (a.enough === false) return a.parts.reduce((s, p) => s + p.short, 0) - b.parts.reduce((s, p) => s + p.short, 0);
  return spare(a) - spare(b);
}

const words = (text: string): string[] =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Whether a stash yarn is the one a pattern names: every word of its name is
 * in the pattern's, and so is its brand, unless the pattern names nothing
 * else ("Kid Silk" is Drops Kid-Silk, but "Drops Alpaca" is not Rowan's).
 */
export function isNamed(patternYarn: string, y: Pick<Yarn, "name" | "brand">): boolean {
  const said = new Set(words(patternYarn));
  const name = words(y.name);
  if (!name.length || !name.every((w) => said.has(w))) return false;
  const brand = words(y.brand);
  if (brand.length && brand.every((w) => said.has(w))) return true;
  return [...said].every((w) => name.includes(w));
}

/** The metres per 100 g a pattern yarn wants: its ball band's, else its weight's span; null when neither is known. */
export function wanted(py: Pick<PatternYarn, "metresPerBall" | "gramsPerBall" | "weightFamily">): { min: number; max: number } | null {
  const own = per100gOf(py);
  if (own > 0) return { min: own * 0.85, max: own * 1.15 };
  const w = WEIGHTS.find((x) => x.key === py.weightFamily);
  return w && Number.isFinite(w.max) ? { min: w.min, max: w.max } : null;
}

/** The weight strands held together knit as, in metres per 100 g. */
export const heldPer100g = (list: number[]): number => 1 / list.reduce((s, m) => s + 1 / m, 0);

/**
 * The ideas for one pattern yarn, by kind: the pattern's own yarn, the same
 * weight, held together, and fluffy yarns for a fluffy strand (which get no
 * ideas by weight: any yarn of the weight is not what it is for). Yarn used
 * up, or already chosen for the project, is left out.
 */
export function ideasFor(py: PatternYarn, need: Need | null, stash: Yarn[], chosen: Set<string> = new Set()): Record<IdeaKind, Idea[]> {
  const open = stash.filter((y) => !y.usedUpAt && !chosen.has(y.id));
  const named = py.name ? open.filter((y) => isNamed(py.name, y)) : [];
  const namedIds = new Set(named.map((y) => y.id));
  const out: Record<IdeaKind, Idea[]> = {
    named: named.map((y) => idea("named", [partFor(y, 1, need)])).sort(byFit),
    weight: [],
    held: [],
    fluffy: [],
  };
  const rest = open.filter((y) => !namedIds.has(y.id));
  if (py.halo) {
    out.fluffy = rest.filter(isFluffy).map((y) => idea("fluffy", [partFor(y, 1, need)])).sort(byFit);
    return out;
  }
  if (py.weightFamily) {
    out.weight = rest.filter((y) => y.yarnWeightFamily === py.weightFamily).map((y) => idea("weight", [partFor(y, 1, need)])).sort(byFit);
  }
  const span = wanted(py);
  if (span) {
    const fits = (m: number) => m >= span.min && m < span.max;
    const known = open.filter((y) => per100gOf(y) > 0);
    const held: Idea[] = [];
    for (const y of known) {
      for (let n = 2; n <= MAX_STRANDS; n++) {
        if (fits(per100gOf(y) / n)) held.push(idea("held", [partFor(y, n, need)]));
      }
    }
    for (let i = 0; i < known.length; i++) {
      for (let j = i + 1; j < known.length; j++) {
        if (fits(heldPer100g([per100gOf(known[i]), per100gOf(known[j])]))) held.push(idea("held", [partFor(known[i], 1, need), partFor(known[j], 1, need)]));
      }
    }
    // Fewer strands first among equals: less to manage.
    const strands = (i: Idea) => i.parts.reduce((s, p) => s + p.strands, 0);
    out.held = held.sort((a, b) => byFit(a, b) || strands(a) - strands(b));
  }
  return out;
}

/** "short by 300 m", "enough", "enough of each", or "" when not known. */
export function fitText(i: Idea): string {
  if (i.enough === null) return "";
  if (i.enough) return i.parts.length > 1 ? "enough of each" : "enough";
  const short = i.parts.filter((p) => !p.enough);
  if (i.parts.length === 1) return `short by ${grouped(short[0].short)} ${short[0].unit}`;
  return short.map((p) => `${p.yarn.name}: short by ${grouped(p.short)} ${p.unit}`).join("; ");
}

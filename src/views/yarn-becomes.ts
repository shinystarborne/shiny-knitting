/**
 * What a stash yarn could become: the library's patterns it could knit, the
 * other way round from the yarn ideas for a pattern (yarn-ideas.ts), with
 * the same rules. A pattern fits when it names this yarn, calls for its
 * weight, or a weight it knits as held double or triple; for a fluffy strand
 * (kid mohair and the like) only a fluffy yarn fits. Where the pattern's
 * amounts per size were read, each size says whether there is enough.
 * Ideas, never a choice: a pattern goes on the yarn's plans only when asked.
 */
import type { Pattern, PatternYarn, Yarn } from "../api";
import { isFluffy, isNamed, wanted } from "./yarn-ideas";
import { grouped, per100gOf } from "./yarn-weight";

/** Strands of one yarn held together, at most, for a pattern it could knit. */
export const MAX_HELD = 3;

export type BecomeHow = "named" | "weight" | "held" | "fluffy";

export interface Become {
  pattern: Pick<Pattern, "id" | "title">;
  /** The pattern's yarn it would be, by name ("" when the pattern names none), and whether the pattern calls for more than one. */
  yarnName: string;
  several: boolean;
  how: BecomeHow;
  /** Strands held together: 1, 2 or 3. */
  strands: number;
  /** The sizes there is enough for, by name ("" for a pattern of one size). */
  enoughFor: string[];
  /** Sizes the pattern gives amounts for; 0 when none were read. */
  sizes: number;
  /** Whether the yarn's own amount could be set against them: false when its metres (and grams) are not known. */
  compared: boolean;
  /** Short by, for the smallest size, when there is enough for none: metres, or grams when only grams are known. */
  short: { amount: number; unit: "m" | "g"; size: string } | null;
}

type Stashed = Pick<Yarn, "name" | "brand" | "fibres" | "yarnWeightFamily" | "metresPerBall" | "gramsPerBall" | "metresLeft" | "gramsLeft" | "usedUpAt">;
type Library = Pick<Pattern, "id" | "title" | "tags" | "yarnWeight" | "yarnWeightFamily" | "yarnNeeds">;

const isBook = (p: Library) => p.tags.some((t) => t.toLowerCase() === "book");

/** The yarns a pattern calls for: as read, or its weight alone. */
function yarnsOf(p: Library): PatternYarn[] {
  const read = p.yarnNeeds?.yarns ?? [];
  if (read.length) return read;
  return p.yarnWeightFamily ? [{ name: "", weight: p.yarnWeight, weightFamily: p.yarnWeightFamily, metresPerBall: 0, gramsPerBall: 0, halo: false, metres: [], grams: [] }] : [];
}

/** How this yarn could be the pattern's yarn, and in how many strands; null when it could not. */
function howFor(py: PatternYarn, y: Stashed): { how: BecomeHow; strands: number } | null {
  if (py.name && isNamed(py.name, y)) return { how: "named", strands: 1 };
  if (py.halo) return isFluffy(y) ? { how: "fluffy", strands: 1 } : null;
  if (py.weightFamily && y.yarnWeightFamily === py.weightFamily) return { how: "weight", strands: 1 };
  const span = wanted(py);
  const per = per100gOf(y);
  if (!span || !(per > 0)) return null;
  if (per >= span.min && per < span.max) return { how: "weight", strands: 1 };
  for (let n = 2; n <= MAX_HELD; n++) if (per / n >= span.min && per / n < span.max) return { how: "held", strands: n };
  return null;
}

/** Which sizes there is enough for, held in `strands`, and what is short for the smallest when none. */
function fit(py: PatternYarn, sizes: string[], y: Stashed, strands: number): Pick<Become, "enoughFor" | "sizes" | "short" | "compared"> {
  const count = Math.max(py.metres.length, py.grams.length);
  const enoughFor: string[] = [];
  let short: Become["short"] = null;
  let compared = false;
  for (let i = 0; i < count; i++) {
    const metres = (py.metres[i] ?? 0) * strands;
    // Grams only for one strand: held together, a yarn's grams are not the pattern's.
    const grams = strands === 1 ? (py.grams[i] ?? 0) : 0;
    const name = count > 1 ? (sizes[i] ?? `Size ${i + 1}`) : "";
    let ok: boolean | null = null;
    let missing: Become["short"] = null;
    if (metres > 0 && y.metresLeft > 0) {
      ok = y.metresLeft >= metres;
      missing = { amount: Math.ceil(metres - y.metresLeft), unit: "m", size: name };
    } else if (grams > 0 && y.gramsLeft > 0) {
      ok = y.gramsLeft >= grams;
      missing = { amount: Math.ceil(grams - y.gramsLeft), unit: "g", size: name };
    }
    if (ok !== null) compared = true;
    if (ok) enoughFor.push(name);
    else if (ok === false && (!short || missing!.amount < short.amount)) short = missing;
  }
  return { enoughFor, sizes: count, short: enoughFor.length ? null : short, compared };
}

const RANK: Record<BecomeHow, number> = { named: 0, weight: 1, fluffy: 1, held: 2 };

/** Enough for a size first (more sizes first), then amounts not known, then short (least short first); then the pattern's own yarn, fewer strands. */
function better(a: Become, b: Become): number {
  const group = (x: Become) => (x.enoughFor.length ? 0 : x.short ? 2 : 1);
  return (
    group(a) - group(b) ||
    b.enoughFor.length - a.enoughFor.length ||
    (a.short?.amount ?? 0) - (b.short?.amount ?? 0) ||
    RANK[a.how] - RANK[b.how] ||
    a.strands - b.strands ||
    a.pattern.title.localeCompare(b.pattern.title)
  );
}

/** The patterns a yarn could knit, the best way for each, best first. None for yarn used up; books are not patterns. */
export function couldBecome(y: Stashed, patterns: Library[]): Become[] {
  if (y.usedUpAt) return [];
  const out: Become[] = [];
  for (const p of patterns) {
    if (isBook(p)) continue;
    const yarns = yarnsOf(p);
    const sizes = p.yarnNeeds?.sizes ?? [];
    let best: Become | null = null;
    for (const py of yarns) {
      const how = howFor(py, y);
      if (!how) continue;
      const b: Become = { pattern: { id: p.id, title: p.title }, yarnName: py.name, several: yarns.length > 1, ...how, ...fit(py, sizes, y, how.strands) };
      if (!best || better(b, best) < 0) best = b;
    }
    if (best) out.push(best);
  }
  return out.sort(better);
}

/** How it would be knitted: "its own yarn", "same weight", "held double", "as the fluffy strand". */
export function howText(b: Become): string {
  const what = b.how === "named" ? "its own yarn" : b.how === "fluffy" ? "as the fluffy strand" : b.how === "held" ? (b.strands === 2 ? "held double" : "held triple") : "same weight";
  // A pattern of several yarns says which this would be.
  return b.several && b.yarnName && b.how !== "named" ? `${what}, for ${b.yarnName}` : what;
}

/** "enough", "enough for S, M", "enough for every size", "short by 300 m for S", "amounts not read", or "its amount not known". */
export function fitText(b: Become): string {
  if (b.enoughFor.length) {
    if (b.sizes <= 1) return "enough";
    return b.enoughFor.length === b.sizes ? "enough for every size" : `enough for ${b.enoughFor.join(", ")}`;
  }
  if (b.short) return `short by ${grouped(b.short.amount)} ${b.short.unit}${b.short.size ? ` for ${b.short.size}` : ""}`;
  return b.sizes && !b.compared ? "its amount not known" : "amounts not read";
}

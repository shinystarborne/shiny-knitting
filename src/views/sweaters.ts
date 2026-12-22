/**
 * How many standard adult sweaters a stash yarn makes, to see at a glance
 * what the stash holds: by its metres and its weight (a pullover's metres per
 * weight are in WEIGHTS), or by its grams when its metres are not known
 * (about 600 g a sweater). A lace yarn also says what it makes held double.
 * A guide to what is there, never a pattern's amount.
 */
import type { Yarn } from "../api";
import { familyByMetres, grouped, per100gOf, weightLabel, WEIGHTS } from "./yarn-weight";

/** Grams a sweater takes, when only the grams are known. */
export const SWEATER_GRAMS = 600;

export interface Sweaters {
  /** How many, as a fraction: 0.66 is two thirds of one. */
  count: number;
  /** "metres": by its metres and weight; "grams": by its grams alone. */
  by: "metres" | "grams";
  /** The weight it was counted as, by key; "" when by grams. */
  family: string;
  /** A lace yarn held double: how many, and the weight that knits as. */
  held: { count: number; family: string } | null;
}

type Amounts = Pick<Yarn, "metresLeft" | "gramsLeft" | "metresPerBall" | "gramsPerBall" | "yarnWeightFamily">;

/** Its weight: as stated, else by its metres per 100 g; "" when neither is known. */
function familyOf(y: Amounts): string {
  if (WEIGHTS.some((w) => w.key === y.yarnWeightFamily)) return y.yarnWeightFamily;
  const per = per100gOf(y);
  return per > 0 ? familyByMetres(per).key : "";
}

const sweaterOf = (family: string) => WEIGHTS.find((w) => w.key === family)?.sweater ?? 0;

/** How many sweaters a yarn makes; null when neither its metres and weight nor its grams are known. */
export function sweatersOf(y: Amounts): Sweaters | null {
  const family = familyOf(y);
  if (y.metresLeft > 0 && family) {
    const per = per100gOf(y);
    // Held double, a lace yarn knits as one of half its metres per 100 g, and each sweater takes its metres twice.
    const heldFamily = family === "lace" && per > 0 ? familyByMetres(per / 2).key : "";
    const held = heldFamily && heldFamily !== "lace" ? { count: y.metresLeft / 2 / sweaterOf(heldFamily), family: heldFamily } : null;
    return { count: y.metresLeft / sweaterOf(family), by: "metres", family, held };
  }
  if (y.gramsLeft > 0) return { count: y.gramsLeft / SWEATER_GRAMS, by: "grams", family: "", held: null };
  return null;
}

/** Several yarns' sweaters together, each counted by its own weight. */
export function sweatersIn(yarns: Amounts[]): number {
  return yarns.reduce((n, y) => n + (sweatersOf(y)?.count ?? 0), 0);
}

/** Sweaters of one weight the stash has to hold before more of it is worth a word: one whole one. */
const PLENTY = 1;

/**
 * What the stash holds of a weight already, for a yarn about to be bought:
 * "DK in the stash: ≈ 6 sweaters"; "" for less than a sweater's worth.
 */
export function inStashText(family: string, yarns: Amounts[]): string {
  const count = sweatersIn(yarns.filter((y) => !!family && familyOf(y) === family));
  return count >= PLENTY ? `${weightLabel(family)} in the stash: ${sweatersText(count)}` : "";
}

/** What a sweater in a weight is taken to need, for a tooltip. */
export const sweaterTakes = (family: string): string => `A standard adult pullover in ${label(family)} takes about ${grouped(sweaterOf(family))} m.`;

const FRACTIONS: [number, string][] = [
  [1 / 6, "⅙"],
  [1 / 4, "¼"],
  [1 / 3, "⅓"],
  [1 / 2, "½"],
  [2 / 3, "⅔"],
  [3 / 4, "¾"],
];

/**
 * "≈ 1.5 sweaters", "≈ 1 sweater", "≈ ⅔ of a sweater", "≈ half a sweater";
 * halves up to 5, whole ones after. "" for too little to say (under a tenth).
 */
export function sweatersText(count: number): string {
  if (!(count >= 0.1)) return "";
  if (count < 0.9) {
    const [, f] = FRACTIONS.reduce((best, x) => (Math.abs(x[0] - count) < Math.abs(best[0] - count) ? x : best));
    return f === "½" ? "≈ half a sweater" : `≈ ${f} of a sweater`;
  }
  const n = count < 5 ? Math.round(count * 2) / 2 : Math.round(count);
  return n === 1 ? "≈ 1 sweater" : `≈ ${n} sweaters`;
}

const label = (family: string) => (WEIGHTS.find((w) => w.key === family)?.label ?? family).toLowerCase().replace(/^dk$/, "DK");

/** A card's line: "≈ ⅔ of a sweater · held double: ≈ ⅓ of a sweater in fingering"; "" for too little. */
export function sweatersLine(s: Sweaters | null): string {
  if (!s) return "";
  const main = sweatersText(s.count);
  if (!main) return "";
  const held = s.held && sweatersText(s.held.count) ? ` · held double: ${sweatersText(s.held.count)} in ${label(s.held.family)}` : "";
  return main + held;
}

/** What the count rests on, for its tooltip. */
export function sweatersHow(s: Sweaters): string {
  return s.by === "grams"
    ? `By the weight, as the metres are not known: about ${SWEATER_GRAMS} g a sweater.`
    : sweaterTakes(s.family);
}

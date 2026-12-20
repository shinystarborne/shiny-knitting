/**
 * Yarn weights in the frontend: the cheat sheet, and the hints in the yarn
 * form that say which weight a ball band's figures or a cone's count make.
 *
 * The backend decides the family that is stored and filtered on
 * (`src-tauri/src/yarn.rs`); this mirrors its table and its reading of a
 * weight, so what the form says is what the filter will do. The harness
 * checks the two against the same cases.
 */
import { groupThousands, metresPer100gIn } from "../text-scan";

export interface Weight {
  key: string;
  label: string;
  /** Metres per 100 g: from `min`, up to but not including `max`. */
  min: number;
  max: number;
  /** Other names for it, as written on ball bands and patterns. */
  aka: string;
  /** The needle sizes it is usually knitted on. */
  needles: string;
  /**
   * Metres a standard adult pullover takes in it: the middle of the usual
   * ranges (yarn charts' 1,000–4,000 yd by weight; ~1,300–2,000 m fingering,
   * 1,100–1,600 m DK, 1,000–1,500 m worsted and aran). A guide, not a pattern.
   */
  sweater: number;
}

/** Lightest first, as `FAMILIES` in yarn.rs. */
export const WEIGHTS: Weight[] = [
  { key: "lace", label: "Lace", min: 460, max: Infinity, aka: "Cobweb, thread, 1–2 ply", needles: "1.5–2.25 mm", sweater: 2400 },
  { key: "fingering", label: "Fingering", min: 360, max: 460, aka: "Sock, baby, 3–4 ply", needles: "2.25–3.25 mm", sweater: 1600 },
  { key: "sport", label: "Sport", min: 300, max: 360, aka: "5 ply", needles: "3.25–3.75 mm", sweater: 1450 },
  { key: "dk", label: "DK", min: 220, max: 300, aka: "Double knit, 8 ply", needles: "3.75–4.5 mm", sweater: 1350 },
  { key: "worsted", label: "Worsted", min: 190, max: 220, aka: "Afghan, 10 ply", needles: "4.5–5 mm", sweater: 1250 },
  { key: "aran", label: "Aran", min: 160, max: 190, aka: "Heavy worsted", needles: "5–5.5 mm", sweater: 1150 },
  { key: "bulky", label: "Bulky", min: 100, max: 160, aka: "12 ply", needles: "5.5–8 mm", sweater: 950 },
  { key: "chunky", label: "Chunky", min: 70, max: 100, aka: "14 ply", needles: "8–9 mm", sweater: 800 },
  { key: "super-chunky", label: "Super chunky", min: 40, max: 70, aka: "Super bulky, roving", needles: "9–15 mm", sweater: 650 },
  { key: "jumbo", label: "Jumbo", min: 0, max: 40, aka: "Arm knitting", needles: "15 mm and up", sweater: 500 },
];

/** As `KEYWORDS` in yarn.rs: specific names first, family names before ply counts. */
const KEYWORDS: [string, string][] = [
  ["super chunky", "super-chunky"],
  ["super-chunky", "super-chunky"],
  ["super bulky", "super-chunky"],
  ["double knit", "dk"],
  ["sock weight", "fingering"],
  ["afghan", "worsted"],
  ["fingering", "fingering"],
  ["finger", "fingering"],
  ["worsted", "worsted"],
  ["chunky", "chunky"],
  ["bulky", "bulky"],
  ["sport", "sport"],
  ["jumbo", "jumbo"],
  ["thread", "lace"],
  ["cobweb", "lace"],
  ["lace", "lace"],
  ["aran", "aran"],
  ["dk", "dk"],
  ["1-ply", "lace"],
  ["1 ply", "lace"],
  ["2-ply", "lace"],
  ["2 ply", "lace"],
  ["3-ply", "fingering"],
  ["3 ply", "fingering"],
  ["4-ply", "fingering"],
  ["4 ply", "fingering"],
  ["5-ply", "sport"],
  ["5 ply", "sport"],
  ["8-ply", "dk"],
  ["8 ply", "dk"],
  ["10-ply", "worsted"],
  ["10 ply", "worsted"],
  ["12-ply", "bulky"],
  ["12 ply", "bulky"],
  ["14-ply", "chunky"],
  ["14 ply", "chunky"],
];

export function familyByMetres(m: number): Weight {
  return WEIGHTS.find((w) => m >= w.min && m < w.max) ?? WEIGHTS[WEIGHTS.length - 1];
}

/** A name in the text, as a whole word. */
function familyByName(text: string): string {
  const lower = text.toLowerCase();
  for (const [word, family] of KEYWORDS) {
    const escaped = word.replace(/[-]/g, "\\-");
    if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(lower)) return family;
  }
  return "";
}

/** "230 m/100g", "400 m per 100 g": a metre figure with its unit. */
export function metresPer100g(text: string): number | null {
  const m = metresPer100gIn(text.toLowerCase());
  return m === null ? null : Math.round(Number.parseFloat(m));
}

/**
 * A cone's count as metres per 100 g: "2/28" is two strands of 28 m to the
 * gram, so 1400 m/100 g; "2/2800" gives the single strand per 100 g and is
 * the same yarn. As `cone_count` in yarn.rs.
 */
export function coneCount(text: string): number | null {
  const re = /(^|[^\d.,])(\d+)\s*\/\s*(\d+)(?![\d.,])\s*([a-z]*)/gi;
  for (const m of text.toLowerCase().matchAll(re)) {
    const strands = Number(m[2]);
    const count = Number(m[3]);
    const unit = m[4];
    if (["m", "g", "kg", "gr", "mtr", "mtrs", "metres", "meters", "gram", "grams", "yd", "yds"].includes(unit)) continue;
    if (strands < 1 || strands > 12) continue;
    const per100g = count >= 100 ? count : count >= 5 ? count * 100 : null;
    if (per100g === null) continue;
    return Math.round(per100g / strands);
  }
  return null;
}

/**
 * Metres per 100 g as typed for deadstock and cone yarn: a figure, or a count
 * such as "2/1400" or "2/28" (700 and 1400). 0 when nothing is typed, null
 * when it cannot be read.
 */
export function readPer100g(text: string): number | null {
  const t = text.trim();
  if (!t) return 0;
  if (t.includes("/")) return coneCount(t);
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/** A yarn's metres per 100 g, from its figures per ball; 0 when they are not known. */
export function per100gOf(y: { metresPerBall: number; gramsPerBall: number }): number {
  return y.metresPerBall > 0 && y.gramsPerBall > 0 ? Math.round((y.metresPerBall * 100) / y.gramsPerBall) : 0;
}

/**
 * Deadstock's metres per 100 g and its cone's grams as figures per ball, as
 * the stash keeps them: the cone is the ball, or 100 g is when it is bought
 * by weight and no cone is said.
 */
export function byWeight(per100g: number, coneGrams: number): { metresPerBall: number; gramsPerBall: number } {
  const grams = coneGrams > 0 ? Math.round(coneGrams) : per100g > 0 ? 100 : 0;
  return { metresPerBall: Math.round((per100g * grams) / 100), gramsPerBall: grams };
}

/** The family a weight as written falls in, as the backend will file it; "" when none. */
export function familyOf(text: string): string {
  const named = familyByName(text);
  if (named) return named;
  const m = metresPer100g(text) ?? coneCount(text);
  return m === null ? "" : familyByMetres(m).key;
}

export function weightLabel(key: string): string {
  return WEIGHTS.find((w) => w.key === key)?.label ?? "";
}

/** "1 400" for 1400: a figure read at a glance. */
export function grouped(n: number): string {
  return groupThousands(String(Math.round(n)));
}

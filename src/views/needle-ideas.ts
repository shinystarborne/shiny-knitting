/**
 * Needle sizes to look for when starting a project: the pattern's own needle
 * size, each chosen yarn's ball band (or, when the band says nothing, the
 * usual sizes for its weight), and with neither, the usual sizes for the
 * pattern's yarn weight. The needle picker offers the free needles of these
 * sizes first; nothing is put on the project until one is chosen.
 */
import type { Pattern, Tool, Yarn } from "../api";
import { sizesOf } from "./needle-size";
import { isFluffy } from "./yarn-ideas";
import { WEIGHTS } from "./yarn-weight";

/** Where sizes come from, and the sizes: each a range in mm, from and to the same for one size. */
export interface NeedleSource {
  label: string;
  ranges: [number, number][];
}

/** A weight family's usual needles in mm: "2.25–3.25 mm" is 2.25 to 3.25; "15 mm and up" has no top. */
export function weightNeedles(family: string): [number, number] | null {
  const w = WEIGHTS.find((x) => x.key === family);
  if (!w) return null;
  const nums = [...w.needles.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  if (!nums.length) return null;
  return [nums[0], nums.length > 1 ? nums[1] : Infinity];
}

const weightLabel = (family: string) => WEIGHTS.find((w) => w.key === family)?.label ?? family;

/**
 * The sizes to look for, most particular first. A fluffy yarn held with
 * another (kid mohair with a main yarn) is knitted on the main yarn's needles,
 * so its own sizes are left out when there is another.
 */
export function needleSources(pattern: Pick<Pattern, "needleSize" | "yarnWeightFamily" | "yarnNeeds"> | null, yarns: Yarn[]): NeedleSource[] {
  const out: NeedleSource[] = [];
  const fromPattern = sizesOf(pattern?.needleSize ?? "").map(Number);
  if (fromPattern.length) out.push({ label: "From the pattern", ranges: fromPattern.map((mm): [number, number] => [mm, mm]) });

  const seen = new Set<string>();
  const distinct = yarns.filter((y) => !seen.has(y.id) && seen.add(y.id));
  const plain = distinct.filter((y) => !isFluffy(y));
  const own = plain.length ? plain : distinct;
  const byWeight = new Map<string, string[]>();
  for (const y of own) {
    const d = y.details;
    if (d && d.needleFrom > 0) {
      const to = d.needleTo > 0 ? d.needleTo : d.needleFrom;
      out.push({ label: `${y.name || "Yarn"} ball band`, ranges: [[Math.min(d.needleFrom, to), Math.max(d.needleFrom, to)]] });
    } else if (weightNeedles(y.yarnWeightFamily)) {
      byWeight.set(y.yarnWeightFamily, [...(byWeight.get(y.yarnWeightFamily) ?? []), y.name]);
    }
  }
  for (const family of byWeight.keys()) out.push({ label: `Usual for ${weightLabel(family)}`, ranges: [weightNeedles(family)!] });

  if (!out.length && pattern) {
    // A pattern naming no needles, with no yarn chosen yet: by the weight it calls for.
    const family = pattern.yarnWeightFamily || (pattern.yarnNeeds?.yarns ?? []).find((y) => !y.halo && y.weightFamily)?.weightFamily || "";
    const range = weightNeedles(family);
    if (range) out.push({ label: `Usual for ${weightLabel(family)}`, ranges: [range] });
  }
  return out;
}

const mm = (n: number) => String(Math.round(n * 100) / 100);

/** "4 mm", "3.5, 4 mm", "3.75–4.5 mm", "15 mm and up". */
export function rangesText(ranges: [number, number][]): string {
  if (ranges.length === 1 && ranges[0][1] === Infinity) return `${mm(ranges[0][0])} mm and up`;
  return `${ranges.map(([a, b]) => (a === b ? mm(a) : `${mm(a)}–${mm(b)}`)).join(", ")} mm`;
}

/** The sources in a line: "From the pattern: 4 mm · Usual for DK: 3.75–4.5 mm". */
export function sourcesText(sources: NeedleSource[]): string {
  return sources.map((s) => `${s.label}: ${rangesText(s.ranges)}`).join(" · ");
}

/** A needle of one of the sizes: hooks, cables and adapters are not needles of a size. */
export function inSizes(t: Pick<Tool, "kind" | "sizeMm">, sources: NeedleSource[]): boolean {
  if (t.kind === "hook" || t.kind === "cable" || t.kind === "adapter" || !(t.sizeMm > 0)) return false;
  return sources.some((s) => s.ranges.some(([a, b]) => t.sizeMm >= a - 0.005 && t.sizeMm <= b + 0.005));
}

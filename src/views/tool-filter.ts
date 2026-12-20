import { CABLE_SIZES, CONNECTORS, TOOL_KINDS, TOOL_MATERIALS, type Tool } from "../api";
import { isPlainNumber } from "../text-scan";

/**
 * Filtering and naming needles and hooks.
 *
 * Done here rather than in SQL: a collection is a few hundred rows at the
 * very most, it is listed whole anyway, and the facet counts fall out of the
 * same list. Pure functions, so the harness checks them directly.
 */

/** Whether a kind has a size in mm: a cable and an adapter have none. */
export const hasSize = (kind: string): boolean => kind !== "cable" && kind !== "adapter";

/**
 * How many of a pair of interchangeable tips are free: 2, 1 or 0. A project
 * with the pair has both; one with a tip, one.
 */
export function tipsFree(t: Tool): number {
  const uses = t.uses ?? [];
  if (uses.some((u) => !u.tip)) return 0;
  return Math.max(0, 2 - uses.length);
}

/** Whether a tool is free: on no active project, or for tips, one of them still free. */
export const isFree = (t: Tool): boolean => (t.kind === "tips" ? tipsFree(t) > 0 : !t.projectId);

/** "one tip", or "" for the pair. */
export function tipLabel(tip: string | undefined): string {
  return tip ? "one tip" : "";
}

/**
 * Ticked boxes per group. Within a group they are OR (4 mm or 4.5 mm), and
 * the groups are AND (4 mm, and free), the same as the library's filters.
 */
export interface ToolFilter {
  search?: string;
  use?: ("free" | "in-use")[];
  kind?: string[];
  size?: string[];
  material?: string[];
  cableSize?: string[];
  /** Cable lengths in cm, as cableLength gives them: a cable's, or a circular's. */
  length?: string[];
  connector?: string[];
  brand?: string[];
}

export interface Facet {
  key: string;
  label: string;
  count: number;
}

/** A size as written on a needle: "4 mm", "3.75 mm". */
export function sizeLabel(mm: number): string {
  return `${trim(mm)} mm`;
}

/** The key a size is filtered on, so 4 and 4.0 are the same box. */
export const sizeKey = (mm: number): string => trim(mm);

export function kindLabel(kind: string): string {
  return TOOL_KINDS.find((k) => k.key === kind)?.label ?? kind;
}

export function materialLabel(material: string): string {
  return TOOL_MATERIALS.find((m) => m.key === material)?.label ?? material;
}

/** A material as a filter key: a typed one in any case is one box. */
export const materialKey = (material: string): string => material.trim().toLowerCase();

/**
 * Brands already used, one spelling each: the one used most, so a brand
 * typed once in lower case does not become the suggestion.
 */
export function knownBrands(tools: Tool[]): string[] {
  return mostUsedSpellings(tools.map((t) => t.brand));
}

/**
 * Materials to suggest: the known ones, then any typed ones already used.
 * "Other" is not suggested; a typed material says more.
 */
export function knownMaterials(tools: Tool[]): string[] {
  const known = TOOL_MATERIALS.filter((m) => m.key !== "other").map((m) => m.label);
  const typed = mostUsedSpellings(
    tools.map((t) => t.material).filter((m) => !TOOL_MATERIALS.some((k) => k.key === materialKey(m))),
  );
  return [...known, ...typed];
}

/**
 * What a typed material is stored as: a known one's key, whichever way it was
 * written, or the text itself. The backend does the same, and also tidies.
 */
export function materialValue(typed: string): string {
  const t = typed.trim();
  const known = TOOL_MATERIALS.find((m) => m.key === t.toLowerCase() || m.label.toLowerCase() === t.toLowerCase());
  return known ? known.key : t;
}

/**
 * One spelling per word compared without case -- the one used most -- sorted.
 * Shared with the yarn form, for its brands and names.
 */
export function mostUsedSpellings(values: string[]): string[] {
  const byKey = new Map<string, Map<string, number>>();
  for (const raw of values) {
    const v = raw.trim();
    if (!v) continue;
    const key = v.toLowerCase();
    const spellings = byKey.get(key) ?? new Map<string, number>();
    spellings.set(v, (spellings.get(v) ?? 0) + 1);
    byKey.set(key, spellings);
  }
  return [...byKey.values()]
    .map((spellings) => [...spellings.entries()].sort((a, b) => b[1] - a[1])[0][0])
    .sort((a, b) => a.localeCompare(b));
}

/**
 * The spelling already in use for a typed value, when it is the same word in
 * another case: typing "chiaogoo" files the needle under "ChiaoGoo".
 */
export function canonical(typed: string, known: string[]): string {
  const t = typed.trim();
  return known.find((k) => k.toLowerCase() === t.toLowerCase()) ?? t;
}

export function cableSizeLabel(size: string): string {
  return CABLE_SIZES.find((c) => c.key === size)?.label ?? size;
}

export function connectorLabel(system: string): string {
  return CONNECTORS.find((c) => c.key === system)?.label ?? system;
}

/**
 * The system a brand's tips and cables belong to, when the brand says: as
 * `tools::connector_of_brand`. Lotus Yarns' fit ChiaoGoo's.
 */
export function connectorOfBrand(brand: string): string {
  const b = brand.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (b.includes("chiaogoo") || b.includes("lotus")) return "chiaogoo";
  if (b.includes("knitpro") || b.includes("knitterspride")) return "knitpro";
  if (b.includes("addi")) return "addi";
  if (b.includes("hiyahiya")) return "hiyahiya";
  if (b.includes("lykke")) return "lykke";
  return "";
}

/**
 * Whether interchangeable tips and a cable fit each other: the same system,
 * and the same connector size where both are said. "unknown" when either
 * has not said its system: it may well fit, so it is not left out.
 */
export function connectorFit(a: Tool, b: Tool): "yes" | "no" | "unknown" {
  if (a.connector && b.connector && a.connector !== b.connector) return "no";
  if (a.cableSize && b.cableSize && a.cableSize !== b.cableSize) return "no";
  if (!a.connector || !b.connector) return "unknown";
  return a.cableSize === b.cableSize || !a.cableSize || !b.cableSize ? "yes" : "unknown";
}

/** What tips are joined with, and a cable with: the other half of an interchangeable needle. */
const OTHER_HALF: Record<string, string> = { tips: "cable", cable: "tips" };

/**
 * The adapter, of those given, that puts these tips on this cable: the same
 * system (or one not said), its tip end the tips' size and its cable end the
 * cable's. None when they differ in system, or a size is not said.
 */
export function adapterFor(tips: Tool, cable: Tool, adapters: Tool[]): Tool | null {
  if (tips.connector && cable.connector && tips.connector !== cable.connector) return null;
  if (!tips.cableSize || !cable.cableSize) return null;
  const system = tips.connector || cable.connector;
  return (
    adapters.find(
      (a) => a.kind === "adapter" && a.cableSize === tips.cableSize && a.adapterTo === cable.cableSize && (!a.connector || !system || a.connector === system),
    ) ?? null
  );
}

/**
 * Whether a tool is worth offering for a project that has these on it: a
 * cable when the project's tips take it (one of them, when it has several),
 * tips when its cable does -- straight, or through an adapter, the project's
 * or one of those `owned` -- and which adapter, when it takes one. Anything
 * else, or with no other half on it yet, always is.
 */
export function fitOnProject(t: Tool, onIt: Tool[], owned: Tool[] = []): { fits: boolean; via: Tool | null } {
  const half = OTHER_HALF[t.kind];
  const others = half ? onIt.filter((o) => o.kind === half) : [];
  if (!others.length || others.some((o) => connectorFit(t, o) !== "no")) return { fits: true, via: null };
  // Its own adapters first, then any other there is.
  const adapters = [...onIt, ...owned.filter((a) => !onIt.includes(a))];
  for (const o of others) {
    const via = t.kind === "tips" ? adapterFor(t, o, adapters) : adapterFor(o, t, adapters);
    if (via) return { fits: true, via };
  }
  return { fits: false, via: null };
}

export function fitsOnProject(t: Tool, onIt: Tool[], owned: Tool[] = []): boolean {
  return fitOnProject(t, onIt, owned).fits;
}

/** The kinds that belong to a system: tips, the cables they go on, and the adapters between. */
const SYSTEM_KINDS = new Set(["tips", "cable", "adapter"]);

/**
 * The system an interchangeable piece belongs to: as said, else as its brand
 * says (Lotus Yarns is ChiaoGoo's). "" for a fixed needle or a hook, and for
 * a piece whose system is not known.
 */
export function systemOf(t: Tool): string {
  if (!SYSTEM_KINDS.has(t.kind)) return "";
  return t.connector || connectorOfBrand(t.brand);
}

/** Kinds by a short name, for the picker's choices: "Tips", "DPNs". */
const KIND_SHORT: Record<string, string> = {
  circular: "Circular",
  tips: "Tips",
  cable: "Cables",
  dpn: "DPNs",
  straight: "Straights",
  hook: "Hooks",
  adapter: "Adapters",
};

/** The order kinds are offered in: what goes on a project most often first. */
export const KIND_ORDER = ["circular", "tips", "cable", "dpn", "straight", "hook", "adapter"];

export function kindShort(kind: string): string {
  return KIND_SHORT[kind] ?? kindLabel(kind);
}

/** Systems by a short name, for the picker's choices. */
const SYSTEM_SHORT: Record<string, string> = {
  chiaogoo: "ChiaoGoo / Lotus",
  knitpro: "KnitPro",
  addi: "addi click",
  hiyahiya: "HiyaHiya",
  lykke: "Lykke",
};

export function systemShort(system: string): string {
  return SYSTEM_SHORT[system] ?? connectorLabel(system);
}

/** What the picker narrows by: words typed, a kind, a system, a connector size, a cable length in cm; each empty for any. */
export interface PickerFilter {
  search: string;
  kind: string;
  system: string;
  cableSize: string;
  length: string;
}

/** Nothing narrowed: every tool. */
export const NO_PICKER_FILTER: PickerFilter = { search: "", kind: "", system: "", cableSize: "", length: "" };

/** The connector sizes in their order, small to large, for sorting and choosing. */
export const CABLE_SIZE_ORDER: string[] = CABLE_SIZES.map((c) => c.key);

/** The cable length a tool has: a cable's, or a fixed circular's tip to tip; 0 for none. */
export function cableLength(t: Tool): number {
  return t.kind === "cable" || t.kind === "circular" ? t.cableCm : 0;
}

/** A length as a choice: "80 cm". */
export const lengthLabel = (cm: string): string => `${cm} cm`;

/**
 * Whether a tool is one the picker shows for what is typed and chosen. Every
 * word typed has to match: a number is a size in mm or a length in cm ("4"
 * is a 4 mm needle and not a 40 cm one; "4 80" a 4 mm on an 80 cm cable),
 * with "mm" or "cm" after it only that; any other word is looked for in the
 * name, the kind, the system, the brand, the material, the project and the
 * notes.
 */
export function pickerMatches(t: Tool, f: PickerFilter): boolean {
  if (f.kind && t.kind !== f.kind) return false;
  if (f.system && systemOf(t) !== f.system) return false;
  if (f.cableSize && t.cableSize !== f.cableSize) return false;
  if (f.length && trim(cableLength(t)) !== f.length) return false;
  const words = f.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const system = systemOf(t);
  const text = [
    describe(t),
    kindLabel(t.kind),
    kindShort(t.kind),
    t.kind === "dpn" ? "dpn" : "",
    system ? `${connectorLabel(system)} ${systemShort(system)}` : "",
    t.brand,
    materialLabel(t.material),
    projectName(t),
    t.notes,
  ]
    .join(" ")
    .toLowerCase();
  const same = (a: number, b: number) => a > 0 && Math.abs(a - b) < 0.001;
  return words.every((w) => {
    const n = /^(\d+(?:[.,]\d+)?)(mm|cm)?$/.exec(w);
    if (!n) return text.includes(w);
    const value = Number(n[1].replace(",", "."));
    const mm = hasSize(t.kind) && same(t.sizeMm, value);
    const cm = same(t.cableCm, value) || same(t.lengthCm, value);
    return n[2] === "mm" ? mm : n[2] === "cm" ? cm : mm || cm;
  });
}

/** The brand as a filter key: the same brand typed two ways is one box. */
const brandKey = (brand: string): string => brand.trim().toLowerCase();

/**
 * The headline of a card: the size, or for a cable, which has none, its
 * length.
 */
export function headline(t: Tool): string {
  if (t.kind === "cable") return t.cableCm ? `${trim(t.cableCm)} cm` : "Cable";
  if (t.kind === "adapter") return t.cableSize && t.adapterTo ? `${cableSizeLabel(t.cableSize)} → ${cableSizeLabel(t.adapterTo)}` : "Adapter";
  return sizeLabel(t.sizeMm);
}

/** The measurements under the headline: "80 cm cable", "20 cm · Small connector". */
export function measurements(t: Tool): string {
  const parts: string[] = [];
  if (t.kind === "circular" && t.cableCm) parts.push(`${trim(t.cableCm)} cm cable`);
  if (t.lengthCm) parts.push(`${trim(t.lengthCm)} cm long`);
  if (t.kind === "adapter") {
    if (t.connector) parts.push(connectorLabel(t.connector));
    if (t.cableSize && t.adapterTo) parts.push(`${cableSizeLabel(t.cableSize).toLowerCase()} tips on a ${cableSizeLabel(t.adapterTo).toLowerCase()} cable`);
    return parts.join(" · ");
  }
  if (t.cableSize || t.connector) parts.push(`${[connectorLabel(t.connector), t.cableSize ? cableSizeLabel(t.cableSize).toLowerCase() : ""].filter(Boolean).join(" ")} connector`.replace(/^(\w)/, (c) => c.toUpperCase()));
  return parts.join(" · ");
}

/** A one-line name for a tool, for lists and pickers: "4 mm circular needle, 80 cm". */
export function describe(t: Tool): string {
  const brand = t.brand ? ` (${t.brand})` : "";
  if (t.kind === "adapter") {
    const ends = t.cableSize && t.adapterTo ? `, ${cableSizeLabel(t.cableSize).toLowerCase()} tips on a ${cableSizeLabel(t.adapterTo).toLowerCase()} cable` : "";
    return `Adapter${ends}${brand}`;
  }
  const kind = kindLabel(t.kind).toLowerCase();
  const name = t.kind === "cable" ? `${kindLabel(t.kind)}` : `${sizeLabel(t.sizeMm)} ${kind}`;
  const size =
    t.kind === "cable" || t.kind === "circular"
      ? t.cableCm
        ? `, ${trim(t.cableCm)} cm`
        : ""
      : t.lengthCm
        ? `, ${trim(t.lengthCm)} cm`
        : "";
  const connector = t.cableSize ? `, ${cableSizeLabel(t.cableSize).toLowerCase()}` : "";
  return `${name}${size}${connector}${brand}`;
}

/** The project a tool is on, or "". */
export function projectName(t: Tool): string {
  return t.projectId ? t.projectName || "A project" : "";
}

function matches(t: Tool, f: ToolFilter): boolean {
  const term = f.search?.trim().toLowerCase();
  if (term) {
    const words = [
      t.brand,
      t.notes,
      t.projectName,
      kindLabel(t.kind),
      materialLabel(t.material),
      hasSize(t.kind) ? `${sizeLabel(t.sizeMm)} ${trim(t.sizeMm)}mm` : "",
    ]
      .join(" ")
      .toLowerCase();
    if (!term.split(/\s+/).every((w) => words.includes(w))) return false;
  }
  if (f.use?.length) {
    const state = isFree(t) ? "free" : "in-use";
    if (!f.use.includes(state)) return false;
  }
  if (f.kind?.length && !f.kind.includes(t.kind)) return false;
  if (f.size?.length && (!hasSize(t.kind) || !f.size.includes(sizeKey(t.sizeMm)))) return false;
  if (f.material?.length && !f.material.includes(materialKey(t.material))) return false;
  if (f.cableSize?.length && !f.cableSize.includes(t.cableSize)) return false;
  if (f.length?.length && !f.length.includes(trim(cableLength(t)))) return false;
  // The system as the picker has it: said, else the brand's.
  if (f.connector?.length && !f.connector.includes(systemOf(t))) return false;
  if (f.brand?.length && !f.brand.includes(brandKey(t.brand))) return false;
  return true;
}

export function filterTools(tools: Tool[], f: ToolFilter): Tool[] {
  return tools.filter((t) => matches(t, f));
}

export function isFiltering(f: ToolFilter): boolean {
  return !!(
    f.search?.trim() ||
    f.use?.length ||
    f.kind?.length ||
    f.size?.length ||
    f.material?.length ||
    f.cableSize?.length ||
    f.length?.length ||
    f.connector?.length ||
    f.brand?.length
  );
}

/**
 * The boxes for each filter group, with how many tools each would show.
 *
 * Fixed groups (kind, material, connector) list every choice, so the list
 * does not shift as the collection grows; sizes and brands list only what is
 * owned, since the possible values are endless.
 */
export function toolFacets(tools: Tool[]): Record<"use" | "kind" | "size" | "material" | "cableSize" | "length" | "connector" | "brand", Facet[]> {
  const count = (pred: (t: Tool) => boolean) => tools.filter(pred).length;

  const sizes = new Map<string, number>();
  for (const t of tools) {
    if (!hasSize(t.kind) || !t.sizeMm) continue;
    sizes.set(sizeKey(t.sizeMm), t.sizeMm);
  }
  const lengths = new Set<number>();
  for (const t of tools) if (cableLength(t) > 0) lengths.add(cableLength(t));
  const brands = new Map<string, string>();
  for (const t of tools) {
    const key = brandKey(t.brand);
    if (key && !brands.has(key)) brands.set(key, t.brand.trim());
  }

  return {
    use: [
      { key: "free", label: "Free", count: count(isFree) },
      { key: "in-use", label: "In use", count: count((t) => !isFree(t)) },
    ],
    kind: TOOL_KINDS.map((k) => ({ key: k.key, label: k.label, count: count((t) => t.kind === k.key) })),
    size: [...sizes.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([key, mm]) => ({ key, label: sizeLabel(mm), count: count((t) => hasSize(t.kind) && sizeKey(t.sizeMm) === key) })),
    // The known materials always ("Other" only once something uses it), then
    // any typed ones, so carbon or casein gets its own box.
    material: [
      ...TOOL_MATERIALS.map((m) => ({ key: m.key as string, label: m.label as string })).filter(
        (m) => m.key !== "other" || tools.some((t) => t.material === "other"),
      ),
      ...knownMaterials(tools)
        .filter((label) => !TOOL_MATERIALS.some((m) => m.label === label))
        .map((label) => ({ key: materialKey(label), label })),
    ].map((m) => ({ ...m, count: count((t) => materialKey(t.material) === m.key) })),
    cableSize: CABLE_SIZES.map((c) => ({ key: c.key, label: c.label, count: count((t) => t.cableSize === c.key) })),
    // Only the lengths owned, shortest first: cables and circulars alike.
    length: [...lengths]
      .sort((a, b) => a - b)
      .map((cm) => ({ key: trim(cm), label: lengthLabel(trim(cm)), count: count((t) => cableLength(t) === cm) })),
    connector: CONNECTORS.map((c) => ({ key: c.key, label: c.label, count: count((t) => systemOf(t) === c.key) })),
    brand: [...brands.entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([key, label]) => ({ key, label, count: count((t) => brandKey(t.brand) === key) })),
  };
}

export type GroupBy = "kind" | "system" | "none";

/** One group of cards on the Needles & hooks page. `key` is unique across groupings ("kind:tips"). */
export interface ToolGroup {
  key: string;
  label: string;
  tools: Tool[];
  free: number;
}

/** Kinds as a group's heading: plural, as a pile of them is. */
const KIND_GROUP: Record<string, string> = {
  circular: "Circular needles",
  tips: "Interchangeable tips",
  cable: "Interchangeable cables",
  dpn: "Double-pointed needles",
  straight: "Straight needles",
  hook: "Crochet hooks",
  adapter: "Adapters",
};

/** Within a group: by size, then connector size, then cable length, else as they came. */
function bySize(a: Tool, b: Tool): number {
  const order = (t: Tool) => (t.cableSize ? CABLE_SIZE_ORDER.indexOf(t.cableSize) : -1);
  return a.sizeMm - b.sizeMm || order(a) - order(b) || cableLength(a) - cableLength(b);
}

/**
 * The cards in groups: by kind, in the order things go on a project; by
 * system, each system's tips, cables and adapters together, then pieces whose
 * system is not known, then fixed needles and hooks; or all in one, unnamed.
 * Groups with nothing in them are left out.
 */
export function groupTools(tools: Tool[], by: GroupBy): ToolGroup[] {
  const make = (key: string, label: string, list: Tool[]): ToolGroup => {
    const sorted = [...list].sort(bySize);
    return { key, label, tools: sorted, free: sorted.filter(isFree).length };
  };
  if (by === "none") return tools.length ? [{ key: "all", label: "", tools: [...tools], free: tools.filter(isFree).length }] : [];
  const groups: ToolGroup[] = [];
  if (by === "kind") {
    const kinds = [...KIND_ORDER, ...new Set(tools.map((t) => t.kind).filter((k) => !KIND_ORDER.includes(k)))];
    for (const kind of kinds) {
      const list = tools.filter((t) => t.kind === kind);
      if (list.length) groups.push(make(`kind:${kind}`, KIND_GROUP[kind] ?? kindLabel(kind), list));
    }
    return groups;
  }
  const known = new Set<string>(CONNECTORS.map((c) => c.key));
  for (const c of CONNECTORS) {
    const list = tools.filter((t) => systemOf(t) === c.key);
    if (list.length) groups.push(make(`system:${c.key}`, c.label, list));
  }
  const unknown = tools.filter((t) => SYSTEM_KINDS.has(t.kind) && !known.has(systemOf(t)));
  if (unknown.length) groups.push(make("system:unknown", "Interchangeable, system not known", unknown));
  const fixed = tools.filter((t) => !SYSTEM_KINDS.has(t.kind));
  if (fixed.length) groups.push(make("system:fixed", "Fixed needles and hooks", fixed));
  return groups;
}

/** A number without trailing zeros: 4, 3.75, 2.5. */
function trim(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/**
 * The sizes typed into the size field: one ("4"), or a set ("2.5, 3, 3.5").
 *
 * Sizes are separated by spaces, semicolons or commas. A lone comma between
 * digits ("3,5", "3,75") is read as a decimal comma, which is how most of
 * Europe writes 3.5: a list of whole sizes written without spaces ("3,4,5")
 * has more than one comma, so it still reads as a list. Duplicates are
 * dropped and the sizes sorted; anything that is not a size comes back in
 * `bad`, to be named in an error.
 */
export function parseSizes(text: string): { sizes: number[]; bad: string[] } {
  const sizes = new Set<number>();
  const bad: string[] = [];
  for (const piece of text.split(/[\s;]+/)) {
    const parts = /^\d+,\d{1,2}$/.test(piece) ? [piece.replace(",", ".")] : piece.split(",");
    for (const part of parts) {
      if (!part) continue;
      const n = Number(part);
      if (Number.isFinite(n) && n > 0 && isPlainNumber(part)) sizes.add(Math.round(n * 100) / 100);
      else bad.push(part);
    }
  }
  return { sizes: [...sizes].sort((a, b) => a - b), bad };
}

/**
 * One change of connector within a set: from this size up, the tips take
 * this cable size. A ChiaoGoo set is two -- small from 2.75 mm, large from
 * 5.5 mm -- and a complete set with mini tips is three.
 */
export interface ConnectorStep {
  from: number;
  size: string;
}

/** The connector a size gets: that of the last step it has reached. */
export function connectorFor(size: number, steps: ConnectorStep[]): string {
  const sorted = [...steps].sort((a, b) => a.from - b.from);
  let found = sorted[0]?.size ?? "";
  for (const step of sorted) if (size >= step.from) found = step.size;
  return found;
}

/** "2.75–5 mm small, 5.5–10 mm large": the sizes grouped by connector. */
export function connectorSummary(sizes: number[], steps: ConnectorStep[]): string {
  const groups: { size: string; first: number; last: number }[] = [];
  for (const mm of [...sizes].sort((a, b) => a - b)) {
    const size = connectorFor(mm, steps);
    const last = groups[groups.length - 1];
    if (last && last.size === size) last.last = mm;
    else groups.push({ size, first: mm, last: mm });
  }
  return groups
    .map((g) => `${g.first === g.last ? trim(g.first) : `${trim(g.first)}–${trim(g.last)}`} mm ${g.size ? cableSizeLabel(g.size).toLowerCase() : "not sure"}`)
    .join(", ");
}

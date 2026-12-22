import { parsePrice, pricePerBall } from "./money";
import { WISH_KINDS, type Shop, type ToolInput, type ToolKind, type Wish, type Yarn } from "../api";
import { ballCount, ballsTimesGrams, numberBefore, trimTrailingSlashes, withoutPer100g } from "../text-scan";
import { isNamed } from "./yarn-ideas";
import { familyOf, weightLabel } from "./yarn-weight";

/**
 * What the Shops and Wishlist tabs share: searching, the wishlist's filters,
 * and telling which shop a link is from. No DOM here, so the harness checks
 * it directly.
 */

export interface Facet {
  key: string;
  label: string;
  count: number;
}

/** The wishlist's filters. A group left empty filters nothing. */
export interface WishFilter {
  search?: string;
  kind?: string[];
  /** Shop ids; "" is no shop. */
  shop?: string[];
  /** Project ids; "" is for nothing in particular. */
  project?: string[];
}

/** The key that stands for "none" in the shop and project filters. */
export const NONE = "";

/** Lower case, without accents, so "rodel" finds "Rödel". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Whether every word searched for is somewhere in the text. */
export function matches(text: string, search: string | undefined): boolean {
  const words = fold(search ?? "").split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(text);
  return words.every((w) => hay.includes(w));
}

/**
 * A link's site, as a person would say it: `https://www.drops.com/en/x` is
 * `drops.com`. Empty for no link, or one that does not parse.
 */
export function siteOf(url: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * The shop a link is from: the one whose address is on the same site, or on
 * a site the link's is part of (a shop at `drops.com` owns `garnstudio.drops.com`).
 * The closest match wins, so a shop listed for a subdomain is preferred.
 */
export function shopForUrl(url: string, shops: Shop[]): Shop | undefined {
  const site = siteOf(url);
  if (!site) return undefined;
  let best: Shop | undefined;
  let bestLength = 0;
  for (const shop of shops) {
    const own = siteOf(shop.url);
    if (!own) continue;
    if ((site === own || site.endsWith(`.${own}`)) && own.length > bestLength) {
      best = shop;
      bestLength = own.length;
    }
  }
  return best;
}

/** Whether some typed text is a web address rather than a name: "https://…", or "knottenwolle.de". */
export function looksLikeAddress(text: string): boolean {
  const t = text.trim();
  return /^https?:\/\//i.test(t) || /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(t);
}

/**
 * Whether a shop is still named after its address, as one added by its
 * address alone is: "knottenwolle.de", or the whole link typed as the name.
 */
export function namedAfterAddress(shop: Shop): boolean {
  const name = shop.name.trim().toLowerCase();
  if (/^https?:\/\//.test(name)) return true;
  const site = siteOf(shop.url);
  return !!site && trimTrailingSlashes(name.replace(/^www\./, "")) === site;
}

/**
 * Shops whose name, address, comment or tags have every word searched for,
 * and that have every tag ticked (tags compared without case).
 */
export function filterShops(shops: Shop[], search: string | undefined, tags: string[] = []): Shop[] {
  const wanted = tags.map((t) => t.toLowerCase());
  return shops.filter((s) => {
    const own = s.tags.map((t) => t.toLowerCase());
    return wanted.every((t) => own.includes(t)) && matches(`${s.name} ${s.url} ${s.comment} ${s.tags.join(" ")}`, search);
  });
}

/**
 * Every tag on a shop, keyed without case and spelled as it was first, with
 * how many shops have it: most used first.
 */
export function shopTagFacets(shops: Shop[]): Facet[] {
  const by = new Map<string, Facet>();
  for (const shop of shops) {
    for (const tag of shop.tags) {
      const key = tag.toLowerCase();
      const facet = by.get(key) ?? { key, label: tag, count: 0 };
      facet.count++;
      by.set(key, facet);
    }
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function kindLabel(kind: string): string {
  return WISH_KINDS.find((k) => k.key === kind)?.label ?? "Other";
}

/** Everything a wishlist search looks through. */
function wishText(w: Wish): string {
  return [w.name, w.amount, w.price, w.url, w.shopName, w.projectName, w.notes, kindLabel(w.kind)].join(" ");
}

export function filterWishes(wishes: Wish[], filter: WishFilter): Wish[] {
  const within = (chosen: string[] | undefined, value: string) => !chosen?.length || chosen.includes(value);
  return wishes.filter(
    (w) =>
      within(filter.kind, w.kind) &&
      within(filter.shop, w.shopId ?? NONE) &&
      within(filter.project, w.projectId ?? NONE) &&
      matches(wishText(w), filter.search),
  );
}

export function isFiltering(filter: WishFilter): boolean {
  return !!(filter.search?.trim() || filter.kind?.length || filter.shop?.length || filter.project?.length);
}

/**
 * The filter boxes, each with how many things still wanted it holds. Every
 * kind is listed; shops and projects only once something is for them, most
 * wanted first, with "none" last.
 */
export function wishFacets(wishes: Wish[]): { kind: Facet[]; shop: Facet[]; project: Facet[] } {
  const wanted = wishes.filter((w) => w.gotAt === null);
  const tally = (key: (w: Wish) => string, label: (w: Wish) => string, none: string): Facet[] => {
    const by = new Map<string, Facet>();
    for (const w of wishes) {
      const k = key(w);
      if (!by.has(k)) by.set(k, { key: k, label: k === NONE ? none : label(w), count: 0 });
    }
    for (const w of wanted) by.get(key(w))!.count++;
    return [...by.values()].sort(
      (a, b) => Number(a.key === NONE) - Number(b.key === NONE) || b.count - a.count || a.label.localeCompare(b.label),
    );
  };
  const shop = tally((w) => w.shopId ?? NONE, (w) => w.shopName, "No shop");
  const project = tally((w) => w.projectId ?? NONE, (w) => w.projectName, "Nothing in particular");
  return {
    kind: WISH_KINDS.map((k) => ({ key: k.key, label: k.label, count: wanted.filter((w) => w.kind === k.key).length })),
    // A lone "No shop" or "Nothing in particular" filters nothing out.
    shop: shop.length === 1 && shop[0].key === NONE ? [] : shop,
    project: project.length === 1 && project[0].key === NONE ? [] : project,
  };
}

// ---------- from the wishlist into the stash ----------

/** What the yarn form starts with, for yarn got from the wishlist. */
export interface YarnStart {
  brand: string;
  name: string;
  colourway: string;
  /** Its weight as the yarn form writes it, "DK"; "" when not known. */
  yarnWeight: string;
  /** Balls bought, from the amount; 0 when it does not say. */
  balls: number;
  notes: string;
  /** When it was got, for the lot's bought date. */
  boughtAt: number | null;
  /** What a ball cost, from the price as typed; null when it says none. */
  price: number | null;
  /** The price as typed is for 100 g ("€8 / 100 g"), as deadstock and cone yarn is sold. */
  deadstock?: boolean;
}

/**
 * Reads a wishlist item as a yarn: "Drops Alpaca, light grey mix" from
 * DROPS is the yarn Alpaca in light grey mix. Only what is there to read is
 * filled; the form shows the rest to be checked.
 */
export function yarnStart(w: Wish): YarnStart {
  const { name, colourway } = nameAndColour(w);
  const balls = ballsIn(w.amount);
  const deadstock = /100\s*g(?![a-z])/i.test(w.price);
  const price = deadstock ? parsePrice(withoutPer100g(w.price)) : pricePerBall(w.price, balls);
  return { brand: w.brand.trim(), name, colourway, yarnWeight: weightLabel(w.yarnWeight), balls, notes: w.notes, boughtAt: w.gotAt, price, deadstock };
}

/** A yarn item's name without its brand, and its colourway: "Alpaca" and "light grey mix". */
function nameAndColour(w: Pick<Wish, "name" | "brand">): { name: string; colourway: string } {
  let name = w.name.trim();
  let colourway = "";
  const comma = name.indexOf(",");
  // "Alpaca, light grey mix" as typed, or "Air – Off White" as a shop titles
  // it. A long last part after a dash is more of the name, not a colour.
  const dash = Math.max(name.lastIndexOf(" – "), name.lastIndexOf(" - "), name.lastIndexOf(" — "));
  if (comma > 0) {
    colourway = name.slice(comma + 1).trim();
    name = name.slice(0, comma).trim();
  } else if (dash > 0 && name.length - dash - 3 <= 40) {
    colourway = name.slice(dash + 3).trim();
    name = name.slice(0, dash).trim();
  }
  const brand = w.brand.trim();
  // The brand is its own field, so it is not said twice.
  if (brand && name.toLowerCase().startsWith(`${brand.toLowerCase()} `)) name = name.slice(brand.length).trim();
  return { name: name || w.name.trim(), colourway };
}

/**
 * The weight of a yarn about to go on the wishlist, by its key: what its name
 * says ("Merino DK"), else that of the same yarn in the stash; "" when
 * neither tells.
 */
export function wishWeight(w: Pick<Wish, "name" | "brand">, stash: Pick<Yarn, "name" | "brand" | "yarnWeightFamily">[]): string {
  const said = familyOf(w.name);
  if (said) return said;
  const { name } = nameAndColour(w);
  return stash.find((y) => y.yarnWeightFamily && isNamed(`${w.brand} ${name}`, y))?.yarnWeightFamily ?? "";
}

/** How many balls an amount says: "6 balls", "6 x 50 g", "6 Knäuel", or just "6". */
export function ballsIn(amount: string): number {
  const text = amount.trim().toLowerCase();
  const n = (v: string) => Number(v.replace(",", "."));
  const counted = ballCount(text);
  if (counted !== null) return n(counted);
  const times = ballsTimesGrams(text);
  if (times !== null) return n(times);
  return /^\d+(?:[.,]\d+)?$/.test(text) ? n(text) : 0;
}

/**
 * Reads a wishlist item as a needle or hook: "4 mm circular, 60 cm" is a
 * 4 mm circular needle with a 60 cm cable. Words in English or German.
 */
export function toolStart(w: Wish): Partial<ToolInput> {
  const text = `${w.name} ${w.amount}`.toLowerCase();
  // In this order: "circular needle, 80 cm cable" is a circular, not a cable.
  const kinds: [ToolKind, RegExp][] = [
    ["hook", /hook|häkel|crochet/],
    ["dpn", /\bdpns?\b|double[- ]?pointed|nadelspiel|strumpfstrick/],
    ["tips", /\btips?\b|spitzen/],
    ["circular", /circular|rundstrick|\bfixed\b/],
    ["cable", /\bcables?\b|\bseil/],
    ["straight", /straight|jackenstrick|single[- ]?point/],
  ];
  const kind = kinds.find(([, re]) => re.test(text))?.[0] ?? "circular";
  const mm = numberBefore(text, "mm");
  const cm = numberBefore(text, "cm");
  const length = cm === null ? 0 : Number(cm.replace(",", "."));
  const longCable = kind === "circular" || kind === "cable";
  return {
    kind,
    sizeMm: mm === null ? 0 : Number(mm.replace(",", ".")),
    lengthCm: longCable ? 0 : length,
    cableCm: longCable ? length : 0,
    brand: w.brand.trim(),
    notes: w.notes,
    // What it cost as typed: one needle's, or a set's when several sizes are typed for it.
    price: parsePrice(w.price),
  };
}


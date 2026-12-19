import type { Gauge } from "./calc";

/**
 * A hat from a head and a swatch: the stitches cast on, in stocking stitch or
 * a rib, worked in the round to the crown, and the crowns that fit that
 * count -- one that follows the rib, wedges in as many sections as divide it
 * evenly, and a gathered top -- each as numbers and as steps. Pure
 * arithmetic, so the harness checks it directly.
 *
 * A hat is knitted smaller than the head -- negative ease -- so it stays on.
 * The stitches are a whole number of the pattern's repeats, so the rib meets
 * itself at the start of the round.
 */

/** The stitch patterns on offer: knits and purls in a repeat; no purls is stocking stitch. */
export const HAT_STITCHES: { key: string; label: string; knits: number; purls: number }[] = [
  { key: "stocking", label: "Stocking stitch", knits: 1, purls: 0 },
  { key: "1x1", label: "1x1 rib (k1, p1)", knits: 1, purls: 1 },
  { key: "2x1", label: "2x1 rib (k2, p1)", knits: 2, purls: 1 },
  { key: "2x2", label: "2x2 rib (k2, p2)", knits: 2, purls: 2 },
  { key: "3x1", label: "3x1 rib (k3, p1)", knits: 3, purls: 1 },
  { key: "3x2", label: "3x2 rib (k3, p2)", knits: 3, purls: 2 },
  { key: "3x3", label: "3x3 rib (k3, p3)", knits: 3, purls: 3 },
  { key: "4x4", label: "4x4 rib (k4, p4)", knits: 4, purls: 4 },
  { key: "5x5", label: "5x5 rib (k5, p5)", knits: 5, purls: 5 },
  { key: "6x6", label: "6x6 rib (k6, p6)", knits: 6, purls: 6 },
];

/** The most knits or purls in a rib's repeat. */
export const MAX_RIB = 12;

export type DecreaseKey = "k2tog" | "ssk" | "paired" | "cdd";

/** How a wedge crown decreases: one stitch a section, or two. */
export const DECREASES: { key: DecreaseKey; label: string; hint: string; each: 1 | 2 }[] = [
  { key: "k2tog", label: "Swirl right (k2tog)", hint: "One decrease at the end of each section: the lines lean right and swirl round the crown", each: 1 },
  { key: "ssk", label: "Swirl left (ssk)", hint: "One decrease at the start of each section: the lines lean left and swirl the other way", each: 1 },
  { key: "paired", label: "Paired lines (ssk, k2tog)", hint: "A decrease at both ends of each section: straight double lines, the crown in flat wedges", each: 2 },
  { key: "cdd", label: "Raised spokes (s2kpo)", hint: "Two stitches taken at once round a centre stitch (s2kpo): straight raised lines", each: 2 },
];

export type CrownKind = "rib" | "wedge" | "gather";

/**
 * One decrease round of a crown. `purl` narrows each purl column by one,
 * `knit` each knit column, `merge` knits each k1, p1 together, `half` is
 * k2tog all round, `wedge` a section's decrease. `knits` and `purls` are the
 * rib after it; `every` is how many rounds it takes with the plain ones
 * after it: 1 for every round, 2 for every other round.
 */
export interface CrownStep {
  op: "purl" | "knit" | "merge" | "half" | "wedge";
  knits: number;
  purls: number;
  from: number;
  to: number;
  every: number;
}

export interface Crown {
  /** "rib", "gather", or "wedge-8" for 8 sections. */
  id: string;
  kind: CrownKind;
  /** Its sections; for the rib, its repeats; 0 for a gathered top. */
  sections: number;
  label: string;
  steps: CrownStep[];
  /** The stitches drawn closed at the top. */
  end: number;
  /** Its rounds, from the first decrease to the last. */
  rounds: number;
}

export interface HatInput {
  /** Rows may be 0: the crown's depth is then estimated. */
  gauge: Gauge;
  /** Round the head, in cm. */
  head: number;
  /** Negative ease, as a percentage of the head: 10 is usual. */
  ease: number;
  /** Brim edge to the top of the crown, in cm; 0 for one from the head. */
  height: number;
  knits: number;
  purls: number;
  /** Stitches chosen in place of the head's count; 0 for the head's. */
  sts: number;
  /** The crown chosen, by id; one that does not fit gives the usual one. */
  crown: string;
  decrease: DecreaseKey;
}

export interface HatResult {
  sts: number;
  /** Stitches in a repeat, and the repeats round. */
  repeat: number;
  repeats: number;
  /** The count the head gives; `sts` is another when one was chosen. */
  fromHead: number;
  /** The hat round, in cm, and how much smaller than the head it is, in %. */
  around: number;
  ease: number;
  height: number;
  heightFromHead: boolean;
  rowsPerCm: number;
  rowsGuessed: boolean;
  crowns: Crown[];
  crown: Crown;
  crownCm: number;
  /** Knitted to this from the cast-on edge before the crown; rounds when the rows are known. */
  bodyCm: number;
  bodyRounds: number | null;
  /** A repeat or two either way (4 or 8 stitches in stocking stitch), and the wedge crowns each would have. */
  nearby: { sts: number; around: number; ease: number; wedges: number[] }[];
  warnings: string[];
}

/** A hat's height from the head, when none is typed: brim edge to the top of the crown. */
export function hatHeight(head: number): number {
  return Math.round(head * 0.37 * 2) / 2;
}

/**
 * The wedge crowns a count has: sections of whole repeats, 4 to 12 of them,
 * 4 stitches or more each. Fewer than 4 sections make a point, not a crown.
 */
export function wedgeSections(sts: number, repeat: number): number[] {
  const repeats = sts / repeat;
  const out: number[] = [];
  for (let n = 4; n <= 12; n++) if (Number.isInteger(repeats / n) && sts / n >= 4) out.push(n);
  return out;
}

/** Rounds a crown takes: each decrease round and the plain ones after it, the last on its own. */
function rounds(steps: CrownStep[]): number {
  return steps.reduce((sum, s, i) => sum + (i === steps.length - 1 ? 1 : s.every), 0);
}

/** k2tog all round until few enough are left to draw closed. */
function halves(steps: CrownStep[], from: number, every = 2): number {
  let cur = from;
  while (cur > 12) {
    const to = Math.ceil(cur / 2);
    steps.push({ op: "half", knits: 1, purls: 0, from: cur, to, every });
    cur = to;
  }
  return cur;
}

/**
 * The crown that follows the rib: each purl column narrowed a stitch at a
 * time down to one, then each knit column, then each knit and purl knitted
 * together, then k2tog round until few are left. A round taking a quarter or
 * more has two plain rounds after it, one taking less has one.
 */
export function ribCrown(sts: number, knits: number, purls: number): Crown | null {
  if (purls < 1) return null;
  const repeats = sts / (knits + purls);
  const steps: CrownStep[] = [];
  let [a, b, cur] = [knits, purls, sts];
  const push = (op: CrownStep["op"], to: number) => {
    steps.push({ op, knits: a, purls: b, from: cur, to, every: to / cur <= 0.75 ? 3 : 2 });
    cur = to;
  };
  while (b > 1) {
    b--;
    push("purl", repeats * (a + b));
  }
  while (a > 1) {
    a--;
    push("knit", repeats * (a + b));
  }
  b = 0;
  push("merge", repeats);
  const end = halves(steps, cur);
  return { id: "rib", kind: "rib", sections: repeats, label: "Following the rib", steps, end, rounds: rounds(steps) };
}

/**
 * A crown in `n` wedges: each section narrowed by one stitch a decrease round
 * (two, paired or centred), about four stitches a round on average -- every
 * other round for 8 single decreases -- and every round twice as often once
 * half the stitches are gone, for a rounded top.
 */
export function wedgeCrown(sts: number, n: number, decrease: DecreaseKey): Crown {
  const each = DECREASES.find((d) => d.key === decrease)?.each ?? 1;
  const width = sts / n;
  const first = Math.max(1, Math.round((n * each) / 4));
  const later = Math.max(1, Math.round(first / 2));
  // Paired decreases want two stitches to work, ssk and k2tog; the rest one.
  const least = decrease === "paired" ? 2 : 1;
  const steps: CrownStep[] = [];
  let cur = width;
  let total = sts;
  while (cur - each >= least) {
    cur -= each;
    const to = cur * n;
    steps.push({ op: "wedge", knits: 1, purls: 0, from: total, to, every: to <= sts / 2 ? later : first });
    total = to;
  }
  const end = halves(steps, total, 1);
  return { id: `wedge-${n}`, kind: "wedge", sections: n, label: `${n} sections`, steps, end, rounds: rounds(steps) };
}

/** A gathered top: k2tog all round, a plain round, again, until few are left. */
export function gatherCrown(sts: number): Crown {
  const steps: CrownStep[] = [];
  const end = halves(steps, sts);
  return { id: "gather", kind: "gather", sections: 0, label: "Gathered top", steps, end, rounds: rounds(steps) };
}

/** Every crown a count has, in the pattern chosen: the rib's, the wedges, a gathered top. */
export function crownsFor(sts: number, knits: number, purls: number, decrease: DecreaseKey): Crown[] {
  const rib = ribCrown(sts, knits, purls);
  return [...(rib ? [rib] : []), ...wedgeSections(sts, knits + purls).map((n) => wedgeCrown(sts, n, decrease)), gatherCrown(sts)];
}

/** The crown chosen when none is: the rib's for a rib, else the wedges nearest 8 sections, else gathered. */
export function usualCrown(crowns: Crown[]): Crown {
  const rib = crowns.find((c) => c.kind === "rib");
  if (rib) return rib;
  const wedges = crowns.filter((c) => c.kind === "wedge").sort((a, b) => Math.abs(a.sections - 8) - Math.abs(b.sections - 8) || b.sections - a.sections);
  return wedges[0] ?? crowns[crowns.length - 1];
}

export function hat(input: HatInput): HatResult | { error: string } {
  const { gauge, knits, purls } = input;
  if (!(gauge.sts > 0)) return { error: "Gauge needed: pick a swatch, or type the stitches." };
  if (!(input.head > 0)) return { error: "Head circumference needed: round the forehead, just above the ears." };
  if (!(input.ease >= 0 && input.ease < 30)) return { error: "Negative ease is a percentage of the head: 10 is usual." };
  if (!(Number.isInteger(knits) && knits >= 1 && knits <= MAX_RIB && Number.isInteger(purls) && purls >= 0 && purls <= MAX_RIB)) {
    return { error: `A rib of 1 to ${MAX_RIB} knits and 0 to ${MAX_RIB} purls.` };
  }
  const repeat = knits + purls;
  const spc = gauge.sts / 10;
  // Stocking stitch has no repeat of its own: a multiple of 8, as hats
  // usually are, has the most crowns.
  const step = purls ? repeat : 8;
  const fromHead = step * Math.max(1, Math.round((input.head * (1 - input.ease / 100) * spc) / step));
  let sts = fromHead;
  if (input.sts > 0) {
    if (!Number.isInteger(input.sts / repeat)) return { error: `The stitches chosen are not a multiple of ${repeat}, the pattern's repeat.` };
    sts = input.sts;
  }
  const rowsGuessed = !(gauge.rows > 0);
  // No rows: as stocking stitch usually has them, about 1.4 rows to a stitch.
  const rowsPerCm = rowsGuessed ? spc * 1.4 : gauge.rows / 10;
  const crowns = crownsFor(sts, knits, purls, input.decrease);
  const crown = crowns.find((c) => c.id === input.crown) ?? usualCrown(crowns);
  const crownCm = crown.rounds / rowsPerCm;
  const heightFromHead = !(input.height > 0);
  const height = heightFromHead ? hatHeight(input.head) : input.height;
  const bodyCm = height - crownCm;
  const around = sts / spc;
  const nearby = (purls ? [-2, -1, 1, 2].map((d) => d * repeat) : [-8, -4, 4, 8])
    .map((d) => sts + d)
    .filter((s) => s > 0)
    .map((s) => ({ sts: s, around: s / spc, ease: (1 - s / spc / input.head) * 100, wedges: wedgeSections(s, repeat) }));

  const warnings: string[] = [];
  if (rowsGuessed) warnings.push("No rows to the gauge: the crown's depth is a guess, so the length to knit before it is too. Rows make it exact.");
  if (bodyCm < 2) warnings.push("The crown is about as deep as the whole hat: a taller hat, or a flatter crown (more sections, or the gathered top).");
  if (sts < 48) warnings.push(`${sts} stitches is few for a hat: a baby's, or a thick yarn. Check the gauge.`);
  if (sts > 180) warnings.push(`${sts} stitches is many for a hat: a fine yarn. Check the gauge.`);
  const ease = (1 - around / input.head) * 100;
  if (ease < 0) warnings.push("The hat is bigger round than the head: it will slip down. Fewer stitches, or more ease.");

  return {
    sts,
    repeat,
    repeats: sts / repeat,
    fromHead,
    around,
    ease,
    height,
    heightFromHead,
    rowsPerCm,
    rowsGuessed,
    crowns,
    crown,
    crownCm,
    bodyCm: Math.max(0, bodyCm),
    bodyRounds: rowsGuessed ? null : Math.max(0, Math.round(bodyCm * rowsPerCm)),
    nearby,
    warnings,
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "every round", "every other round", "every 3rd round". */
export function everyRounds(every: number): string {
  return every === 1 ? "every round" : every === 2 ? "every other round" : `every ${every}${every === 3 ? "rd" : "th"} round`;
}

/** The rib as it is worked: "k2, p2"; stocking stitch has no purls. */
function ribText(knits: number, purls: number): string {
  return purls ? `k${knits}, p${purls}` : "knit";
}

/** A crown's set-up and decrease rounds, in the order knitted, ending drawn closed. */
export function crownSteps(crown: Crown, input: Pick<HatInput, "knits" | "purls" | "decrease">, sts: number): string[] {
  const out: string[] = [];
  const knitDec = input.decrease === "ssk" ? "ssk" : "k2tog";
  const steps = crown.steps;
  const after = (s: CrownStep, i: number, rib: boolean) =>
    i === steps.length - 1 ? "" : ` Then ${plural(s.every - 1, rib ? "round" : "plain round")}${rib ? " as the stitches now are (knit the knits, purl the purls)" : ""}.`;
  if (crown.kind === "rib") {
    steps.forEach((s, i) => {
      const rib = s.op === "purl" || s.op === "knit";
      let how = "";
      if (s.op === "purl") how = `*k${s.knits}, p2tog${s.purls - 1 ? `, p${s.purls - 1}` : ""}* around`;
      if (s.op === "knit") how = `*${knitDec}${s.knits - 1 ? `, k${s.knits - 1}` : ""}, p${s.purls}* around`;
      if (s.op === "merge") how = "*k2tog* around, each knit stitch with the purl after it";
      if (s.op === "half") how = `*k2tog* around${s.from % 2 ? ", k1 at the end" : ""}`;
      const now = rib ? ` (k${s.knits}, p${s.purls})` : "";
      out.push(`Decrease round ${i + 1}: ${how}: ${s.to} stitches${now}.${after(s, i, rib)}`);
    });
  } else if (crown.kind === "wedge") {
    const n = crown.sections;
    const width = sts / n;
    const each = DECREASES.find((d) => d.key === input.decrease)?.each ?? 1;
    out.push(
      input.purls
        ? `The crown is in stocking stitch: knit every round from here.`
        : `The crown: ${n} sections of ${width} stitches.`,
    );
    out.push(
      input.decrease === "cdd"
        ? `Mark stitch ${Math.ceil(width / 2)} and every ${width}th after it: ${n} spokes, each a centre stitch.`
        : `Place a marker after every ${width} stitches: ${n} sections, the start of the round one of them.`,
    );
    const round =
      input.decrease === "k2tog"
        ? "*knit to 2 before the marker, k2tog*"
        : input.decrease === "ssk"
          ? "*ssk, knit to the marker*"
          : input.decrease === "paired"
            ? "*ssk, knit to 2 before the marker, k2tog*"
            : "*knit to 1 before a marked stitch, slip 2 together knitwise, k1, pass the 2 slipped over, mark the stitch just made*";
    out.push(`Decrease round: ${round} around: ${n * each} stitches fewer.`);
    const wedges = steps.filter((s) => s.op === "wedge");
    // Runs of decrease rounds at the same spacing.
    for (let i = 0; i < wedges.length; ) {
      let j = i;
      while (j + 1 < wedges.length && wedges[j + 1].every === wedges[i].every) j++;
      const count = j - i + 1;
      out.push(
        count === 1
          ? `Work the decrease round once: ${wedges[i].from} → ${wedges[j].to} stitches.${j < steps.length - 1 && wedges[i].every > 1 ? ` Then ${plural(wedges[i].every - 1, "plain round")}.` : ""}`
          : `Work the decrease round ${everyRounds(wedges[i].every)} ${count} times, knitting the rounds between: ${wedges[i].from} → ${wedges[j].to} stitches.`,
      );
      i = j + 1;
    }
    for (const s of steps.filter((x) => x.op === "half")) out.push(`*k2tog* around${s.from % 2 ? ", k1 at the end" : ""}: ${s.to} stitches.`);
  } else {
    steps.forEach((s, i) => out.push(`*k2tog* around${s.from % 2 ? ", k1 at the end" : ""}: ${s.to} stitches.${i === steps.length - 1 ? "" : ` Then ${plural(s.every - 1, "plain round")}.`}`));
  }
  out.push(`Break the yarn, leaving 20 cm. Thread it through the ${crown.end} stitches left, twice, draw them closed and fasten off inside. Weave in the ends.`);
  return out;
}

/** The steps, in the order knitted, with lengths in the unit shown. */
export function hatSteps(r: HatResult, input: HatInput, len: (cm: number) => string): string[] {
  const rib = input.purls > 0;
  const rounds = r.bodyRounds !== null ? ` (about ${r.bodyRounds} rounds)` : "";
  return [
    `Cast on ${r.sts} stitches${rib ? ` (${r.repeats} repeats of k${input.knits}, p${input.purls})` : ""} with a stretchy cast-on, such as the long-tail. Join in the round without twisting, and mark the start of the round.`,
    rib
      ? `Work *${ribText(input.knits, input.purls)}* around until the hat measures ${len(r.bodyCm)} from the cast-on edge${rounds}.`
      : `Knit every round until the hat measures ${len(r.bodyCm)} from the cast-on edge${rounds}.`,
    ...crownSteps(r.crown, input, r.sts),
  ];
}

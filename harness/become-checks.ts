/**
 * Checks for what a stash yarn could become: the library's patterns that
 * name it, call for its weight, or its weight held double or triple (a
 * fluffy strand only a fluffy yarn), each saying the sizes there is enough
 * for or how much is short; books left out. The stash card saying what there
 * is enough for, and the yarn's form listing them with Plan.
 *
 * Run with the harness open:
 *   window.__becomeChecks()
 */
import type { Pattern, PatternYarn, Yarn } from "../src/api";
import { couldBecome, fitText, howText } from "../src/views/yarn-becomes";
import { keep } from "./keep";

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

function check(results: CheckResult[], name: string, condition: unknown, detail = ""): void {
  results.push({ name, ok: !!condition, detail: condition ? "" : detail });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(pred: () => boolean, what: string, timeoutMs = 10000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await wait(40);
  }
}

const want = (f: Partial<PatternYarn>): PatternYarn => ({ name: "", weight: "", weightFamily: "", metresPerBall: 0, gramsPerBall: 0, halo: false, metres: [], grams: [], ...f });
const pattern = (id: string, title: string, f: Partial<Pattern> = {}) =>
  ({ id, title, tags: [], yarnWeight: "", yarnWeightFamily: "", yarnNeeds: { sizes: [], yarns: [] }, ...f }) as Pattern;
const yarn = (f: Partial<Yarn>) => ({ name: "", brand: "", fibres: [], yarnWeightFamily: "", metresPerBall: 0, gramsPerBall: 0, metresLeft: 0, gramsLeft: 0, usedUpAt: null, ...f }) as Yarn;
const line = (list: ReturnType<typeof couldBecome>) => list.map((b) => `${b.pattern.id}: ${howText(b)}, ${fitText(b)}`).join(" | ");

function pure(results: CheckResult[]): void {
  const sizes = ["S", "M", "L"];
  const library = [
    pattern("raglan", "Raglan", { yarnWeightFamily: "dk", yarnNeeds: { sizes, yarns: [want({ name: "Drops Merino Extra Fine", weightFamily: "dk", metres: [900, 1100, 1300] })] } }),
    pattern("hat", "Hat", { yarnWeightFamily: "dk", yarnNeeds: { sizes: [], yarns: [want({ weightFamily: "dk", metres: [150] })] } }),
    pattern("aran", "Aran cardigan", { yarnWeightFamily: "aran" }),
    pattern("cowl", "Fluffy cowl", { yarnNeeds: { sizes: [], yarns: [want({ name: "Sock", weightFamily: "fingering", metres: [300] }), want({ name: "Kid Silk", weightFamily: "lace", halo: true, metres: [250] })] } }),
    pattern("book", "A book of hats", { tags: ["book"], yarnWeightFamily: "dk" }),
    pattern("lace", "Lace shawl", { yarnWeightFamily: "lace" }),
  ];
  const merino = yarn({ name: "Merino Extra Fine", brand: "Drops", yarnWeightFamily: "dk", metresPerBall: 105, gramsPerBall: 50, metresLeft: 1050, gramsLeft: 500 });
  const list = couldBecome(merino, library);
  check(results, "a DK yarn: the patterns for DK, the one naming it first among those it has enough for; books left out", list.map((b) => b.pattern.id).join() === "raglan,hat", line(list));
  check(results, "…the pattern naming it says its own yarn, and the sizes there is enough for", howText(list[0]) === "its own yarn" && fitText(list[0]) === "enough for S", line(list));
  check(results, "…one size: just enough", fitText(list[1]) === "enough" && howText(list[1]) === "same weight", line(list));

  const sock = yarn({ name: "Sock", brand: "Opal", yarnWeightFamily: "fingering", metresPerBall: 420, gramsPerBall: 100, metresLeft: 1260, gramsLeft: 300 });
  const sockList = couldBecome(sock, library);
  check(results, "a fingering yarn held double knits as DK (420 m → 210 m per 100 g: worsted, so none)", !sockList.some((b) => b.how === "held" && b.pattern.id === "raglan"), line(sockList));
  const fine = yarn({ name: "Fine", yarnWeightFamily: "fingering", metresPerBall: 500, gramsPerBall: 100, metresLeft: 1500, gramsLeft: 300 });
  const fineList = couldBecome(fine, library);
  check(results, "…500 m per 100 g held double is 250: DK, and it takes twice the metres", fineList.some((b) => b.pattern.id === "raglan" && howText(b) === "held double" && fitText(b) === "short by 300 m for S"), line(fineList));
  check(results, "…a pattern of several yarns says which this would be", sockList.some((b) => b.pattern.id === "cowl" && howText(b) === "its own yarn" && fitText(b) === "enough"), line(sockList));
  const lace = yarn({ name: "Cobweb", yarnWeightFamily: "lace", metresPerBall: 1200, gramsPerBall: 100, metresLeft: 2400, gramsLeft: 200 });
  const laceList = couldBecome(lace, library);
  check(results, "held triple, when double is not enough: 1 200 m per 100 g as 400, fingering", laceList.some((b) => b.pattern.id === "cowl" && howText(b) === "held triple, for Sock"), line(laceList));
  check(results, "…a pattern with only its weight: the amounts not read", laceList.some((b) => b.pattern.id === "lace" && fitText(b) === "amounts not read"), line(laceList));
  const mohair = yarn({ name: "Cloud", fibres: [{ name: "Kid mohair", percent: 70 }], yarnWeightFamily: "lace", metresPerBall: 200, gramsPerBall: 25, metresLeft: 400, gramsLeft: 50 });
  const mohairList = couldBecome(mohair, library);
  check(results, "a fluffy yarn: the fluffy strand of a pattern", mohairList.some((b) => b.pattern.id === "cowl" && howText(b) === "as the fluffy strand, for Kid Silk" && fitText(b) === "enough"), line(mohairList));
  check(results, "…a plain yarn is never the fluffy strand", !couldBecome(yarn({ name: "Lace wool", yarnWeightFamily: "lace", metresPerBall: 800, gramsPerBall: 100, metresLeft: 800 }), library).some((b) => b.how === "fluffy"));
  const weighed = yarn({ name: "Merino", yarnWeightFamily: "dk", gramsLeft: 200 });
  check(results, "its metres not known: said so, against amounts in metres", fitText(couldBecome(weighed, library).find((b) => b.pattern.id === "hat")!) === "its amount not known");
  check(results, "used up: nothing", couldBecome({ ...merino, usedUpAt: 1 }, library).length === 0);
}

interface Store {
  patterns: { id: string; yarnNeeds?: unknown }[];
  yarns: Record<string, unknown>[];
}

export async function verifyBecomes() {
  const results: CheckResult[] = [];
  const store = (window as unknown as { __store: Store }).__store;
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const card = (id: string) => document.querySelector<HTMLElement>(`.stash .card[data-open="${id}"]`);
  const form = () => document.querySelector<HTMLElement>(".modal-backdrop:not(.hidden) .modal");
  const restore = keep(["patterns"]);
  try {
    pure(results);

    // The DK sock pattern, its amounts read: 400, 600 and 900 m.
    store.patterns.find((p) => p.id === "p3")!.yarnNeeds = { sizes: ["S", "M", "L"], yarns: [want({ name: "", weight: "DK", weightFamily: "dk", metres: [400, 600, 900] })] };
    tab("patterns");
    tab("stash");
    await waitFor(() => !!card("y2"), "the stash cards");
    await wait(300);
    const said = card("y2")!.querySelector<HTMLElement>('[data-el="becomes"]');
    check(results, "the card says what there is enough for", said?.textContent === "Enough for: Long Sock (40 pages)" && /Enough for: Long Sock/.test(said?.title ?? ""), said?.textContent ?? "none");
    check(results, "…and nothing on a yarn with nothing it has enough for", !card("y3")!.querySelector('[data-el="becomes"]'));

    card("y2")!.click();
    await waitFor(() => !!form()?.querySelector('[data-el="becomes"] .become'), "the yarn's form");
    const rows = () => [...form()!.querySelectorAll<HTMLElement>('[data-el="becomes"] .become')].map((li) => li.textContent!.replace(/\s+/g, " ").trim());
    check(results, "its form lists the patterns it could knit, with how and whether there is enough", rows()[0] === "Long Sock (40 pages) same weight enough for S Plan", rows().join(" | "));
    form()!.querySelector<HTMLElement>('[data-act="plan-become"]')!.click();
    const plans = [...form()!.querySelectorAll('[data-el="plans"] .plan-title')].map((s) => s.textContent);
    check(results, "Plan puts it on the yarn's plans, and it says Planned", plans.includes("Long Sock (40 pages)") && /Planned$/.test(rows()[0]), `${plans.join()} | ${rows()[0]}`);
    (form()!.querySelector('[data-act="cancel"]') as HTMLElement).click();
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    (document.querySelector('.modal-backdrop:not(.hidden) [data-act="cancel"]') as HTMLElement | null)?.click();
    restore();
    tab("patterns");
  }
  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__becomeChecks = verifyBecomes;

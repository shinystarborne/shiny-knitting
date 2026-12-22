/**
 * Checks for the stash in sweaters: a yarn's metres against a standard adult
 * pullover in its weight (its grams, about 600 g a sweater, when its metres
 * are not known), said as "≈ 1.5 sweaters" or "≈ ⅔ of a sweater", a lace yarn
 * also held double; the stash cards saying it, with what it rests on; and the
 * Stash header saying it for the whole stash, or for what the filters leave.
 *
 * Run with the harness open:
 *   window.__sweaterChecks()
 */
import type { Yarn } from "../src/api";
import { inStashText, sweatersHow, sweatersIn, sweatersLine, sweatersOf, sweatersText } from "../src/views/sweaters";
import { WEIGHTS } from "../src/views/yarn-weight";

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

const amounts = (f: Partial<Yarn>) => ({ metresLeft: 0, gramsLeft: 0, metresPerBall: 0, gramsPerBall: 0, yarnWeightFamily: "", ...f });

function pure(results: CheckResult[]): void {
  check(results, "a sweater's metres for every weight, lighter yarn taking more", WEIGHTS.every((w, i) => w.sweater > 0 && (i === 0 || WEIGHTS[i - 1].sweater > w.sweater)) && WEIGHTS.find((w) => w.key === "dk")?.sweater === 1350);

  check(results, "in words: halves, whole ones, and fractions under one", sweatersText(1.5) === "≈ 1.5 sweaters" && sweatersText(1.1) === "≈ 1 sweater" && sweatersText(2.3) === "≈ 2.5 sweaters" && sweatersText(12.4) === "≈ 12 sweaters", [1.5, 1.1, 2.3, 12.4].map(sweatersText).join(" | "));
  check(results, "…⅔, half, ¼ of a sweater; too little says nothing", sweatersText(0.66) === "≈ ⅔ of a sweater" && sweatersText(0.5) === "≈ half a sweater" && sweatersText(0.27) === "≈ ¼ of a sweater" && sweatersText(0.05) === "", [0.66, 0.5, 0.27, 0.05].map(sweatersText).join(" | "));

  const dk = sweatersOf(amounts({ metresLeft: 2025, gramsLeft: 900, metresPerBall: 225, gramsPerBall: 100, yarnWeightFamily: "dk" }))!;
  check(results, "metres by the weight: 2 025 m of DK is 1.5 sweaters", dk.by === "metres" && dk.count === 1.5 && sweatersLine(dk) === "≈ 1.5 sweaters" && sweatersHow(dk) === "A standard adult pullover in DK takes about 1 350 m.", `${dk.count} ${sweatersHow(dk)}`);
  const unnamed = sweatersOf(amounts({ metresLeft: 800, gramsLeft: 200, metresPerBall: 400, gramsPerBall: 100 }))!;
  check(results, "…no weight said: by its metres per 100 g (400 is fingering)", unnamed.family === "fingering" && unnamed.count === 0.5);
  const weighed = sweatersOf(amounts({ gramsLeft: 400 }))!;
  check(results, "no metres: by the grams, 600 g a sweater, and said so", weighed.by === "grams" && sweatersLine(weighed) === "≈ ⅔ of a sweater" && /600 g a sweater/.test(sweatersHow(weighed)));
  check(results, "nothing known: nothing", sweatersOf(amounts({})) === null && sweatersLine(null) === "");
  const lace = sweatersOf(amounts({ metresLeft: 2400, gramsLeft: 300, metresPerBall: 800, gramsPerBall: 100, yarnWeightFamily: "lace" }))!;
  check(results, "a lace yarn: its own, and held double in the weight that makes", sweatersLine(lace) === "≈ 1 sweater · held double: ≈ ¾ of a sweater in fingering", sweatersLine(lace));
  check(results, "the stash together, each yarn by its own weight", Math.abs(sweatersIn([amounts({ metresLeft: 1350, yarnWeightFamily: "dk" }), amounts({ metresLeft: 800, yarnWeightFamily: "fingering" }), amounts({ gramsLeft: 300 })]) - 2) < 1e-9);
}

/** What the wishlist form says of a weight the stash has already. */
function nudge(results: CheckResult[]): void {
  const dk = amounts({ metresLeft: 2700, gramsLeft: 1200, metresPerBall: 225, gramsPerBall: 100, yarnWeightFamily: "dk" });
  const unnamed = amounts({ metresLeft: 5400, gramsLeft: 2400, metresPerBall: 225, gramsPerBall: 100 });
  const sock = amounts({ metresLeft: 800, gramsLeft: 200, metresPerBall: 400, gramsPerBall: 100, yarnWeightFamily: "fingering" });
  check(results, "a weight the stash has: how many sweaters, its yarns together", inStashText("dk", [dk, unnamed, sock]) === "DK in the stash: ≈ 6 sweaters", inStashText("dk", [dk, unnamed, sock]));
  check(results, "…less than a sweater's worth, none, or no weight known: nothing", inStashText("fingering", [dk, sock]) === "" && inStashText("aran", [dk]) === "" && inStashText("", [dk, amounts({ gramsLeft: 6000 })]) === "");
}

export async function verifySweaters() {
  const results: CheckResult[] = [];
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  try {
    pure(results);
    nudge(results);

    tab("stash");
    await waitFor(() => document.querySelectorAll(".stash .card[data-open]").length > 0, "the stash cards");
    await wait(300);
    const yarns = await (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<Yarn[]> } }).__TAURI_INTERNALS__.invoke("list_yarns", { filter: {} });
    const cards = [...document.querySelectorAll<HTMLElement>(".stash .card[data-open]")];
    const wrong = cards.filter((card) => {
      const y = yarns.find((x) => x.id === card.dataset.open);
      const line = card.querySelector<HTMLElement>('[data-el="sweaters"]');
      const want = y ? sweatersLine(sweatersOf(y)) : "";
      return (line?.textContent ?? "") !== want || (!!line && line.title !== sweatersHow(sweatersOf(y!)!));
    });
    check(results, "each card says how many sweaters, as worked out, with what it rests on", cards.length > 0 && !wrong.length, wrong.map((c) => c.dataset.open).join());
    check(results, "…at least one card says it", cards.some((c) => /sweater/.test(c.querySelector('[data-el="sweaters"]')?.textContent ?? "")));

    const header = () => document.querySelector<HTMLElement>('.stash .lib-title [data-el="total"]')!;
    const all = sweatersText(sweatersIn(yarns));
    check(results, "the header says the whole stash in sweaters, beside its weight", !!all && header().textContent!.startsWith("In the stash: ") && header().textContent!.includes(` · ${all} in ${yarns.length} yarn`), `${header().textContent} / ${all}`);
    check(results, "…and what a sweater is taken to be", /standard adult pullovers.*600 g a sweater/.test(header().title), header().title);

    // Filtered to one weight, only what is shown counts.
    const box = document.querySelector<HTMLInputElement>('.stash input[data-filter="yarnWeight"][value="dk"]')!;
    const dk = yarns.filter((y) => y.yarnWeightFamily === "dk");
    box.click();
    await waitFor(() => header().textContent!.startsWith("Shown: "), "the filtered total");
    const some = sweatersText(sweatersIn(dk));
    check(results, "filtered: the sweaters in what is shown", dk.length > 0 && dk.length < yarns.length && !!some && some !== all && header().textContent!.includes(` · ${some} in ${dk.length} yarn`), `${header().textContent} / ${some}`);
    box.click();
    await waitFor(() => header().textContent!.startsWith("In the stash: "), "the whole total again");

    // A search that finds nothing has no sweaters to say.
    const search = document.querySelector<HTMLInputElement>(".stash .search")!;
    search.value = "no such yarn anywhere";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => / in 0 yarns/.test(header().textContent!), "an empty total");
    check(results, "nothing shown: no sweaters said", !/sweater/i.test(header().textContent! + header().title), header().textContent!);
    search.value = "";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => header().textContent!.startsWith("In the stash: "), "the whole total after the search");
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    tab("patterns");
  }
  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__sweaterChecks = verifySweaters;

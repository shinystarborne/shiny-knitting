/**
 * Checks for needle sizes suggested when starting a project: the pattern's
 * own needle size, a chosen yarn's ball band or, when it says nothing, the
 * usual sizes for its weight, and with neither the pattern's yarn weight; and
 * the project form's needle picker listing the free needles of those sizes
 * first, saying so when none is free.
 *
 * Run with the harness open:
 *   window.__needleIdeaChecks()
 */
import type { Pattern, Tool, Yarn } from "../src/api";
import { inSizes, needleSources, rangesText, sourcesText, weightNeedles } from "../src/views/needle-ideas";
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

type PatternBits = Pick<Pattern, "needleSize" | "yarnWeightFamily" | "yarnNeeds">;
const pattern = (f: Partial<PatternBits>): PatternBits => ({ needleSize: "", yarnWeightFamily: "", ...f });

/** A stash yarn with only what the sizes are read from. */
const yarn = (id: string, f: Partial<Yarn>): Yarn => ({ id, name: "", brand: "", yarnWeightFamily: "", fibres: [], ...f }) as Yarn;
const band = (from: number, to: number) => ({ gaugeSts: 0, gaugeRows: 0, needleFrom: from, needleTo: to, care: [] });

function pure(results: CheckResult[]): void {
  check(results, "a weight's usual needles, from the cheat sheet", JSON.stringify(weightNeedles("dk")) === "[3.75,4.5]" && weightNeedles("jumbo")?.[1] === Infinity && weightNeedles("") === null);

  const fromPattern = needleSources(pattern({ needleSize: "3.5mm and 4mm", yarnWeightFamily: "dk" }), []);
  check(results, "the pattern's needle size first, each size it names", sourcesText(fromPattern) === "From the pattern: 3.5, 4 mm", sourcesText(fromPattern));

  const karisma = yarn("k", { name: "Karisma", yarnWeightFamily: "dk", details: band(4, 4.5) });
  const both = needleSources(pattern({ needleSize: "4 mm" }), [karisma]);
  check(results, "a chosen yarn's ball band, after the pattern", sourcesText(both) === "From the pattern: 4 mm · Karisma ball band: 4–4.5 mm", sourcesText(both));

  const dk = [yarn("a", { name: "Merino DK", yarnWeightFamily: "dk" }), yarn("b", { name: "Cotton DK", yarnWeightFamily: "dk" })];
  check(results, "a ball band saying nothing: the weight's usual sizes, once for two yarns of it", sourcesText(needleSources(null, dk)) === "Usual for DK: 3.75–4.5 mm", sourcesText(needleSources(null, dk)));
  check(results, "…a ball band of one size", sourcesText(needleSources(null, [yarn("c", { name: "Sock", details: band(3, 0) })])) === "Sock ball band: 3 mm");

  const mohair = yarn("m", { name: "Kid Silk", yarnWeightFamily: "lace", fibres: [{ name: "Mohair", percent: 70 }] });
  check(results, "a fluffy yarn held with another: the other's needles only", sourcesText(needleSources(null, [mohair, dk[0]])) === "Usual for DK: 3.75–4.5 mm");
  check(results, "…a fluffy yarn alone: its own", sourcesText(needleSources(null, [mohair])) === "Usual for Lace: 1.5–2.25 mm");

  const aran = pattern({ yarnWeightFamily: "aran" });
  check(results, "no needle size, no yarn chosen: the pattern's weight", sourcesText(needleSources(aran, [])) === "Usual for Aran: 5–5.5 mm");
  check(results, "…once a yarn is chosen, the yarn's instead", sourcesText(needleSources(aran, [dk[0]])) === "Usual for DK: 3.75–4.5 mm");
  const read = pattern({ yarnNeeds: { sizes: [], yarns: [{ name: "Kid Silk", weight: "lace", weightFamily: "lace", halo: true, metresPerBall: 0, gramsPerBall: 0, metres: [], grams: [] }, { name: "Sock", weight: "fingering", weightFamily: "fingering", halo: false, metresPerBall: 0, gramsPerBall: 0, metres: [], grams: [] }] } });
  check(results, "…or the weight of the yarn read from it, not the fluffy one", sourcesText(needleSources(read, [])) === "Usual for Fingering: 2.25–3.25 mm", sourcesText(needleSources(read, [])));
  check(results, "nothing to go by: nothing", needleSources(pattern({}), []).length === 0 && needleSources(null, []).length === 0);

  check(results, "sizes in words", rangesText([[4, 4]]) === "4 mm" && rangesText([[3.75, 4.5]]) === "3.75–4.5 mm" && rangesText([[15, Infinity]]) === "15 mm and up");

  const dkSources = needleSources(null, [dk[0]]);
  const tool = (kind: Tool["kind"], sizeMm: number) => ({ kind, sizeMm });
  check(results, "a needle in the range is of the sizes, its ends too", inSizes(tool("circular", 4), dkSources) && inSizes(tool("dpn", 3.75), dkSources) && inSizes(tool("tips", 4.5), dkSources));
  check(results, "…one outside it is not", !inSizes(tool("circular", 5), dkSources) && !inSizes(tool("straight", 3.5), dkSources));
  check(results, "…nor a hook, a cable or an adapter", !inSizes(tool("hook", 4), dkSources) && !inSizes(tool("cable", 0), dkSources) && !inSizes(tool("adapter", 4), dkSources));
}

export async function verifyNeedleIdeas() {
  const results: CheckResult[] = [];
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const form = () => document.querySelector<HTMLElement>(".modal-backdrop:not(.hidden) .project-form");
  const change = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const tools = () => form()!.querySelector<HTMLElement>('[data-el="tools"]')!;
  const hint = () => tools().querySelector<HTMLElement>('[data-el="needle-ideas"]');
  const heads = () => [...tools().querySelectorAll(".tool-options-head")].map((h) => h.textContent).join(" | ");
  const option = (id: string) => tools().querySelector<HTMLElement>(`[data-act="tool-use"][data-id="${id}"]`);
  const suggested = () => [...tools().querySelectorAll<HTMLElement>("[data-act=tool-use][data-suggested]")].map((b) => b.dataset.id).join(",");
  const restore = keep(["tools", "projects", "projectYarns", "projectTools", "projectLog"]);

  try {
    pure(results);

    // The seed's six needles alone, as the seed put them on: other suites add their own.
    const store = (window as unknown as { __store: { tools: { id: string }[]; projectTools: { projectId: string; toolId: string; addedAt: number; releasedAt: number | null }[] } }).__store;
    store.tools = store.tools.filter((t) => /^t[1-6]$/.test(t.id));
    store.projectTools = [
      { projectId: "pr1", toolId: "t1", addedAt: Date.now(), releasedAt: null },
      { projectId: "pr2", toolId: "t2", addedAt: Date.now(), releasedAt: null },
    ];

    tab("projects");
    await waitFor(() => !!document.querySelector('.projects [data-act="add"]'), "the Projects tab");
    (document.querySelector('.projects [data-act="add"]') as HTMLElement).click();
    await waitFor(() => !!form()?.querySelector('[data-el="tool-add"]'), "the new project form");
    check(results, "no pattern, no yarn: no sizes, the list as before", !hint() && heads() === "Free | On another project — moves it here", heads());

    const patternField = form()!.querySelector<HTMLInputElement>('[data-f="pattern"]')!;
    const sock = (window as unknown as { __store: { patterns: { id: string; title: string }[] } }).__store.patterns.find((p) => p.title === "Featherweight Lace Sock")!;
    change(patternField, sock.id);
    check(results, "a pattern naming 4 mm: said, and the free 4 mm circular first", hint()?.textContent === "From the pattern: 4 mm" && suggested() === "t3" && heads().startsWith("Free in these sizes | Free, other sizes"), `${hint()?.textContent} ${suggested()} ${heads()}`);
    check(results, "…the 4 mm on another project stays with the others there, not put first", option("t2")?.dataset.group === "elsewhere" && option("t2")?.dataset.suggested === undefined);

    change(patternField, "p4");
    check(results, "a pattern naming no needles: the usual sizes for its weight", /^Usual for Aran: 5–5\.5 mm/.test(hint()?.textContent ?? ""), hint()?.textContent ?? "");
    check(results, "…none of them free, and said so (a 5 mm hook is not a needle)", /No free needles in 5–5\.5 mm\.$/.test(hint()?.textContent ?? "") && !suggested() && heads().startsWith("Free |"), `${hint()?.textContent} ${heads()}`);

    const yarnSel = form()!.querySelector<HTMLSelectElement>('[data-el="yarns"] [data-el="yarn-add"]')!;
    change(yarnSel, "y2");
    form()!.querySelector<HTMLButtonElement>('[data-el="yarns"] [data-act="yarn-use"]')!.click();
    check(results, "a DK yarn chosen: its usual sizes, and the free 4 mm first", hint()?.textContent === "Usual for DK: 3.75–4.5 mm" && suggested() === "t3", `${hint()?.textContent} ${suggested()}`);

    // Something typed in the search stays, and the sizes still lead.
    const find = tools().querySelector<HTMLInputElement>('[data-el="tool-find"]')!;
    find.value = "circular";
    find.dispatchEvent(new Event("input", { bubbles: true }));
    check(results, "searched, the sizes still lead what is shown", suggested() === "t3" && heads().startsWith("Free in these sizes"), heads());

    option("t3")!.click();
    check(results, "chosen, it is on the project and no longer offered", /4 mm circular/i.test(tools().querySelector(".tool-list")?.textContent ?? "") && !option("t3"), tools().querySelector(".tool-list")?.textContent ?? "");

    form()!.querySelector<HTMLButtonElement>('[data-el="yarns"] [data-act="yarn-remove"]')!.click();
    check(results, "the yarn taken off: back to the pattern's weight", /^Usual for Aran/.test(hint()?.textContent ?? ""), hint()?.textContent ?? "");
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

(window as unknown as Record<string, unknown>).__needleIdeaChecks = verifyNeedleIdeas;

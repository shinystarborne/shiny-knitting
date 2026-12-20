/**
 * Checks for yarn ideas from a pattern: what a size takes, the pattern's own
 * yarn found in the stash by its name, yarns of the same weight, yarns held
 * together to make the weight (strands as 1 / (1/a + 1/b) in m/100 g), the
 * stash's fluffy yarns for a fluffy strand, each with enough or how much is
 * short; and the project form's panel: the size choosing the amounts (and
 * kept as the project's size), metres typed, Use putting a yarn on.
 *
 * Run with the harness open:
 *   window.__yarnIdeaChecks()
 */
import type { PatternYarn, Yarn, YarnNeeds } from "../src/api";
import { fitText, heldPer100g, ideasFor, isFluffy, isNamed, needOf, needsText, partFor } from "../src/views/yarn-ideas";
import { pick } from "../src/views/yarn-ideas-panel";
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

/** A stash yarn as listed, its metres and grams left from its balls. */
function yarn(id: string, f: Partial<Yarn> & { balls: number }): Yarn {
  const grams = f.balls * (f.gramsPerBall ?? 0);
  return {
    id,
    name: "",
    brand: "",
    colourway: "",
    yarnWeight: "",
    yarnWeightFamily: "",
    metresPerBall: 0,
    gramsPerBall: 0,
    photoPath: "",
    notes: "",
    fibres: [],
    superwash: false,
    plans: [],
    usedUpAt: null,
    usedIn: [],
    plannedIn: [],
    addedAt: 0,
    lots: [{ id: `${id}-l`, yarnId: id, dyeLot: "", balls: f.balls, gramsLeft: grams, location: "", boughtAt: null, weighed: true, leftover: false } as Yarn["lots"][number]],
    gramsLeft: grams,
    ballsTotal: f.balls,
    metresLeft: f.balls * (f.metresPerBall ?? 0),
    projects: [],
    ...f,
  } as Yarn;
}

const want = (f: Partial<PatternYarn>): PatternYarn => ({ name: "", weight: "", weightFamily: "", metresPerBall: 0, gramsPerBall: 0, halo: false, metres: [], grams: [], ...f });

const names = (list: { parts: { yarn: Yarn; strands: number }[] }[]) => list.map((i) => i.parts.map((p) => `${p.yarn.id}${p.strands > 1 ? `x${p.strands}` : ""}`).join("+")).join(",");

function pure(results: CheckResult[]): void {
  const py = want({ name: "Drops Alpaca", weightFamily: "fingering", metres: [800, 900, 1000], grams: [240, 270, 300] });
  const sizes = ["S", "M", "L"];
  check(results, "a size picks its amount", JSON.stringify(needOf(py, sizes, 1)) === '{"metres":900,"grams":270}');
  check(results, "…none chosen, sizes that differ: no amount", needOf(py, sizes, null) === null);
  check(results, "…one size, or every size the same: no size needed", needOf(want({ metres: [500] }), [], null)?.metres === 500 && needOf(want({ metres: [400, 400] }), ["S", "M"], null)?.metres === 400);
  check(results, "…nothing said: nothing", needOf(want({}), [], null) === null);

  check(results, "the pattern's yarn: every word of the stash yarn's name, and its brand", isNamed("Drops Alpaca", { name: "Alpaca", brand: "Drops" }) && isNamed("Jamieson's Shetland Sock", { name: "Shetland Sock", brand: "Jamieson's" }));
  check(results, "…another brand's yarn of the name is not it", !isNamed("Drops Alpaca", { name: "Alpaca", brand: "Rowan" }));
  check(results, "…a pattern naming only the yarn takes any brand's", isNamed("Kid Silk", { name: "Kid-Silk", brand: "Drops" }) && !isNamed("Kid Silk", { name: "Kid Silk Haze", brand: "Rowan" }));
  check(results, "fluffy: by fibre or by name", isFluffy({ name: "Cloud", brand: "", fibres: [{ name: "Kid mohair", percent: 70 }] }) && isFluffy({ name: "Brushed Alpaca Silk", brand: "Drops", fibres: [] }) && !isFluffy({ name: "Merino", brand: "", fibres: [{ name: "Wool", percent: 100 }] }));
  check(results, "strands held together: two fingering at 400 knit as 200", heldPer100g([400, 400]) === 200 && Math.round(heldPer100g([800, 400])) === 267);

  const a = yarn("a", { name: "Alpaca", brand: "Drops", yarnWeightFamily: "fingering", metresPerBall: 167, gramsPerBall: 50, balls: 6 }); // 1002 m
  const b = yarn("b", { name: "Sock", brand: "Opal", yarnWeightFamily: "fingering", metresPerBall: 400, gramsPerBall: 100, balls: 1 }); // 400 m
  const c = yarn("c", { name: "Lace Merino", yarnWeightFamily: "lace", metresPerBall: 800, gramsPerBall: 100, balls: 4 }); // 3200 m
  const d = yarn("d", { name: "Kid-Silk", brand: "Drops", yarnWeightFamily: "lace", metresPerBall: 210, gramsPerBall: 25, balls: 4, fibres: [{ name: "Mohair", percent: 75 }] }); // 840 m
  const gone = yarn("e", { name: "Old sock", yarnWeightFamily: "fingering", metresPerBall: 400, gramsPerBall: 100, balls: 5, usedUpAt: 1 });
  const stash = [a, b, c, d, gone];

  const part = partFor(b, 1, { metres: 900, grams: 0 });
  check(results, "a yarn against the metres: short by what is missing", part.enough === false && part.short === 500 && part.unit === "m" && part.grams === 225, JSON.stringify({ ...part, yarn: undefined }));
  check(results, "…held 2 strands, it takes twice the metres", partFor(c, 2, { metres: 900, grams: 0 }).metres === 1800 && partFor(c, 2, { metres: 900, grams: 0 }).enough === true);
  check(results, "…grams alone, compared in grams", partFor(b, 1, { metres: 0, grams: 150 }).unit === "g" && partFor(b, 1, { metres: 0, grams: 150 }).short === 50);
  check(results, "…nothing known: no verdict", partFor(b, 1, null).enough === null);

  const main = ideasFor(py, { metres: 900, grams: 0 }, stash);
  check(results, "the pattern's yarn first, found in the stash", names(main.named) === "a" && main.named[0].enough === true);
  check(results, "same weight: the rest of that weight, used up yarn left out", names(main.weight) === "b" && fitText(main.weight[0]) === "short by 500 m", `${names(main.weight)} ${fitText(main.weight[0])}`);
  check(results, "held together: the lace held double first (enough), then those short", main.held[0] && names([main.held[0]]) === "cx2" && main.held[0].enough === true && main.held.slice(1).every((i) => i.enough === false), names(main.held));
  check(results, "…two different yarns together, enough of each or what each is short", main.held.some((i) => names([i]) === "c+d" && fitText(i) === "Kid-Silk: short by 60 m"), main.held.map((i) => `${names([i])}:${fitText(i)}`).join(" "));
  check(results, "…a thicker yarn is never split into strands", !main.held.some((i) => i.parts.some((p) => p.yarn.id === "a" && p.strands > 1)));
  const dk = ideasFor(want({ weightFamily: "dk" }), { metres: 800, grams: 0 }, stash);
  check(results, "DK: the lace held 3 strands", dk.held.some((i) => names([i]) === "cx3"), names(dk.held));
  const halo = ideasFor(want({ name: "Kid Silk", weightFamily: "lace", halo: true }), { metres: 500, grams: 0 }, [...stash, yarn("f", { name: "Cloud", fibres: [{ name: "Suri alpaca", percent: 60 }], yarnWeightFamily: "lace", metresPerBall: 300, gramsPerBall: 50, balls: 1 })]);
  check(results, "a fluffy strand: the stash's fluffy yarns, not any of the weight", names(halo.named) === "d" && names(halo.fluffy) === "f" && !halo.weight.length && !halo.held.length, `${names(halo.named)} ${names(halo.fluffy)} ${names(halo.weight)}`);
  check(results, "yarn already on the project is not suggested again", !names(ideasFor(py, null, stash, new Set(["a"])).named));

  const needs: YarnNeeds = { sizes, yarns: [{ ...py, weight: "fingering" }, want({ name: "Kid Silk", weightFamily: "lace", halo: true, grams: [50, 50, 75] })] };
  check(results, "the amounts in words, a line a yarn", needsText(needs) === "Drops Alpaca, Fingering: S 800 m · M 900 m · L 1 000 m\nKid Silk, Lace (fluffy): S 50 g · M 50 g · L 75 g", needsText(needs));

  const two = yarn("t", { name: "Two lots", metresPerBall: 100, gramsPerBall: 50, balls: 2 });
  two.lots = [
    { ...two.lots[0], id: "small", gramsLeft: 50, balls: 1 },
    { ...two.lots[0], id: "big", gramsLeft: 150, balls: 3 },
  ];
  check(results, "Use takes the lot holding the most, planned at what is needed or all of it", JSON.stringify(pick(two, 100)) === '{"yarnId":"t","lotId":"big","plannedGrams":100}' && pick(two, 400).plannedGrams === 150 && pick(two, null).plannedGrams === null);
}

interface Store {
  patterns: { id: string; title: string; yarnNeeds?: YarnNeeds; sizeIndex?: number | null }[];
  yarns: Record<string, unknown>[];
  projects: { id: string; name: string; size?: string }[];
}

export async function verifyYarnIdeas() {
  const results: CheckResult[] = [];
  const store = (window as unknown as { __store: Store }).__store;
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const form = () => document.querySelector<HTMLElement>(".modal-backdrop:not(.hidden) .project-form");
  const panel = () => form()?.querySelector<HTMLElement>('[data-el="yarn-ideas"]') ?? null;
  const groups = () => [...(panel()?.querySelectorAll<HTMLElement>(".yarn-ideas-group") ?? [])];
  const rows = (g: number) => [...(groups()[g]?.querySelectorAll<HTMLElement>(".yarn-idea") ?? [])].map((li) => li.textContent!.replace(/\s+/g, " ").trim());
  const change = (el: HTMLInputElement | HTMLSelectElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const restore = keep(["patterns", "yarns", "projects", "projectYarns", "projectTools", "projectLog"]);

  try {
    pure(results);

    const p3 = store.patterns.find((p) => p.id === "p3")!;
    p3.sizeIndex = null;
    p3.yarnNeeds = {
      sizes: ["S", "M", "L"],
      yarns: [
        want({ name: "Jamieson's Shetland Sock", weight: "fingering", weightFamily: "fingering", metresPerBall: 400, gramsPerBall: 100, metres: [800, 1000, 1200], grams: [200, 250, 300] }),
        want({ name: "Kid Silk", weight: "lace", weightFamily: "lace", halo: true, metres: [400, 500, 600] }),
      ],
    };
    const y2 = store.yarns.find((y) => y.id === "y2")!;
    store.yarns.push({
      ...structuredClone(y2),
      id: "yk",
      name: "Kid-Silk",
      brand: "Drops",
      colourway: "Fog",
      yarnWeight: "lace",
      metresPerBall: 210,
      gramsPerBall: 25,
      fibres: [{ name: "Mohair", percent: 75 }],
      lots: [{ id: "lk", yarnId: "yk", dyeLot: "", balls: 2, gramsLeft: 50, location: "", boughtAt: null }],
    });

    tab("projects");
    await waitFor(() => !!document.querySelector('.projects [data-act="add"]'), "the Projects tab");
    (document.querySelector('.projects [data-act="add"]') as HTMLElement).click();
    await waitFor(() => !!form()?.querySelector('[data-el="yarns"] .tool-add'), "the new project form");
    check(results, "no pattern: no ideas", panel()!.hidden);
    const pattern = form()!.querySelector<HTMLInputElement>('[data-f="pattern"]')!;
    change(pattern, "p3");
    check(results, "a pattern with its yarn read: ideas for each yarn it calls for", !panel()!.hidden && groups().length === 2, panel()?.textContent ?? "");
    const size = () => panel()!.querySelector<HTMLSelectElement>('[data-el="idea-size"]')!;
    check(results, "…a size to choose, none yet", [...size().options].map((o) => o.textContent).join() === "Choose…,S,M,L" && size().value === "");
    check(results, "…without a size, no amount, and so no verdict", /a size gives the amount/.test(groups()[0].textContent ?? "") && rows(0)[0]?.startsWith("The pattern's yarn Jamieson's Shetland Sock") && !/enough|short/.test(rows(0)[0] ?? ""), rows(0).join(" | "));
    change(size(), "1");
    const need = (g: number) => groups()[g].querySelector<HTMLInputElement>('[data-el="idea-need"]')!;
    check(results, "the size gives the metres: the pattern's own yarn, enough", need(0).value === "1000" && /enough$/.test(rows(0)[0].replace(/ Use$/, "")), `${need(0).value} ${rows(0)[0]}`);
    check(results, "the fluffy strand: the stash's kid silk, short by what is missing", /Kid Silk · Lace · fluffy/.test(groups()[1].textContent ?? "") && rows(1).length === 1 && /Drops Kid-Silk · Fog \(420 m\) short by 80 m/.test(rows(1)[0]), `${groups()[1].textContent?.replace(/\s+/g, " ")}`);
    change(need(0), "2500");
    check(results, "metres typed are used instead", /short by 500 m/.test(rows(0)[0]), rows(0)[0]);
    groups()[0].querySelector<HTMLButtonElement>('[data-act="idea-use"]')!.click();
    const chosen = () => [...form()!.querySelectorAll<HTMLElement>('[data-el="yarns"] .yarn-chosen')];
    const planned = () => form()!.querySelector<HTMLInputElement>('[data-el="yarns"] [data-el="planned"]')?.value;
    check(results, "Use puts it on, from the lot holding the most, planned at all that lot has", chosen().length === 1 && /Shetland Sock · Peat — lot L42/.test(chosen()[0].textContent ?? "") && planned() === "300", `${chosen()[0]?.textContent?.replace(/\s+/g, " ")} ${planned()}`);
    check(results, "…and it is not suggested again", !rows(0).some((r) => /Shetland Sock · Peat/.test(r)), rows(0).join(" | "));

    const before = store.projects.length;
    form()!.querySelector<HTMLInputElement>('[data-f="name"]')!.value = "Idea socks";
    (form()!.querySelector('[data-act="save"]') as HTMLElement).click();
    await waitFor(() => store.projects.length === before + 1 && !form(), "the project saved");
    const made = store.projects.find((p) => p.name === "Idea socks");
    check(results, "the size chosen is kept as the project's size", made?.size === "M", JSON.stringify(made));

    // A pattern with only a weight: ideas by the weight, metres to type.
    // Saving opens the new project, so back to the tab first.
    tab("patterns");
    tab("projects");
    await waitFor(() => !!document.querySelector('.projects [data-act="add"]'), "the Projects tab again");
    (document.querySelector('.projects [data-act="add"]') as HTMLElement).click();
    await waitFor(() => !!form()?.querySelector('[data-el="yarns"] .tool-add'), "the form again");
    const fingering = store.patterns.find((p) => p.title === "Featherweight Lace Sock")!;
    change(form()!.querySelector<HTMLInputElement>('[data-f="pattern"]')!, fingering.id);
    check(results, "a pattern with only its weight: stash yarn of the weight, no size", groups().length === 1 && /Fingering yarn/.test(groups()[0].textContent ?? "") && !panel()!.querySelector('[data-el="idea-size"]') && rows(0).some((r) => /Same weight Jamieson's Shetland Sock/.test(r)), groups()[0]?.textContent?.replace(/\s+/g, " "));
    change(form()!.querySelector<HTMLInputElement>('[data-f="pattern"]')!, "");
    check(results, "no pattern again: the ideas go", panel()!.hidden);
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

(window as unknown as Record<string, unknown>).__yarnIdeaChecks = verifyYarnIdeas;

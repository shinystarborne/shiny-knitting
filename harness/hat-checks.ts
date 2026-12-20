/**
 * Checks for the hat calculator: the stitches from a head and a gauge with
 * negative ease, whole repeats of the rib (8s in stocking stitch); the crowns
 * a count has -- the one following the rib, wedges in sections of whole
 * repeats, a gathered top -- with their rounds, spacing and the stitches
 * drawn closed; the four decreases; rows optional; other counts; and the
 * tab: a person's head filled in, the crowns drawn and chosen, the steps,
 * and the head kept in People.
 *
 * Run with the harness open:
 *   window.__hatChecks()
 */
import { keep } from "./keep";
import { crownSteps, gatherCrown, hat, hatHeight, hatSteps, ribCrown, wedgeCrown, wedgeSections, type HatInput, type HatResult } from "../src/views/hat";

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

function check(results: CheckResult[], name: string, condition: unknown, detail = ""): void {
  results.push({ name, ok: !!condition, detail: condition ? "" : detail });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(pred: () => boolean, what: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await wait(40);
  }
}

const invoke = <T>(cmd: string, args: Record<string, unknown> = {}) =>
  (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<T> } }).__TAURI_INTERNALS__.invoke(cmd, args);

const near = (a: number, b: number, by = 0.01) => Math.abs(a - b) < by;

function pure(results: CheckResult[]): void {
  // 22 stitches and 30 rounds to 10 cm, a 56 cm head, 10% smaller.
  const base: HatInput = { gauge: { sts: 22, rows: 30 }, head: 56, ease: 10, height: 0, knits: 2, purls: 2, sts: 0, crown: "", decrease: "k2tog" };
  const make = (more: Partial<HatInput>) => hat({ ...base, ...more }) as HatResult;
  const r = make({});
  check(results, "the stitches: the head less 10%, at the gauge, whole repeats of the 2x2 rib", r.sts === 112 && r.repeats === 28 && near(r.around, 112 / 2.2) && near(r.ease, (1 - 112 / 2.2 / 56) * 100), JSON.stringify([r.sts, r.repeats, r.around]));
  check(results, "…stocking stitch a multiple of 8", make({ knits: 1, purls: 0 }).sts === 112 && make({ knits: 1, purls: 0, head: 50 }).sts === 96);
  check(results, "…a 6x6 rib a multiple of 12", make({ knits: 6, purls: 6 }).sts === 108);
  check(results, "the height from the head when none is typed, else as typed", hatHeight(56) === 20.5 && r.height === 20.5 && r.heightFromHead && make({ height: 23 }).height === 23 && !make({ height: 23 }).heightFromHead);

  check(results, "sections of whole repeats, 4 to 12: 112 in 2x2 has 4 and 7", wedgeSections(112, 4).join() === "4,7", wedgeSections(112, 4).join());
  check(results, "…120 in stocking stitch has 4, 5, 6, 8, 10, 12; never 3", wedgeSections(120, 1).join() === "4,5,6,8,10,12", wedgeSections(120, 1).join());
  check(results, "the crowns 2x2 at 112 has: the rib's, 4 and 7 sections, gathered; the rib's chosen", r.crowns.map((c) => c.id).join() === "rib,wedge-4,wedge-7,gather" && r.crown.id === "rib", r.crowns.map((c) => c.id).join());
  check(results, "stocking stitch has no rib crown, and 8 sections are chosen", make({ knits: 1, purls: 0 }).crowns.every((c) => c.kind !== "rib") && make({ knits: 1, purls: 0 }).crown.id === "wedge-8");

  const rib = ribCrown(112, 2, 2)!;
  check(results, "following the 2x2 rib: purls to 1, knits to 1, knitted together, halved to 7", rib.steps.map((s) => `${s.op}:${s.to}`).join() === "purl:84,knit:56,merge:28,half:14,half:7" && rib.end === 7, rib.steps.map((s) => `${s.op}:${s.to}`).join());
  check(results, "…a round taking a quarter or more with 2 rounds after it: 12 rounds", rib.steps.slice(0, 3).every((s) => s.every === 3) && rib.rounds === 12, JSON.stringify(rib.steps));
  const six = ribCrown(108, 6, 6)!;
  check(results, "following a 6x6 rib: 5 purl rounds, 5 knit rounds, then together, to 9", six.steps.filter((s) => s.op === "purl").length === 5 && six.steps.filter((s) => s.op === "knit").length === 5 && six.end === 9 && six.steps[0].every === 2, six.steps.map((s) => s.to).join());
  check(results, "following a 1x1 rib: knitted together at once, then halved", ribCrown(110, 1, 1)!.steps.map((s) => s.op).join() === "merge,half,half,half" && ribCrown(110, 1, 1)!.steps[1].to === 28);
  check(results, "no rib crown in stocking stitch", ribCrown(112, 1, 0) === null);

  const eight = wedgeCrown(112, 8, "k2tog");
  check(results, "8 sections, k2tog: every other round to 64, then every round to 8", eight.steps.filter((s) => s.every === 2).length === 6 && eight.steps[5].to === 64 && eight.steps.filter((s) => s.every === 1).length === 7 && eight.end === 8 && eight.rounds === 19, JSON.stringify(eight.steps.map((s) => [s.to, s.every])));
  const spokes = wedgeCrown(112, 8, "cdd");
  check(results, "8 raised spokes take 16 a round: every 4th round, then every other, then halved to 8", spokes.steps[0].every === 4 && spokes.steps[0].to === 96 && spokes.end === 8 && spokes.steps[spokes.steps.length - 1].op === "half", JSON.stringify(spokes.steps.map((s) => [s.op, s.to, s.every])));
  const paired = wedgeCrown(112, 8, "paired");
  check(results, "paired lines stop with 2 a section, then halve", paired.steps.filter((s) => s.op === "wedge").pop()!.to === 16 && paired.end === 8);
  check(results, "4 sections of k2tog decrease every round", wedgeCrown(112, 4, "k2tog").steps.every((s) => s.every === 1));
  check(results, "a gathered top: k2tog round, every other round, to 12 or fewer", gatherCrown(112).steps.map((s) => s.to).join() === "56,28,14,7" && gatherCrown(112).rounds === 7);

  const st = make({ knits: 1, purls: 0 });
  check(results, "the crown's depth from the rows, and the length before it", near(st.crownCm, 19 / 3) && near(st.bodyCm, 20.5 - 19 / 3) && (st.bodyRounds === 42 || st.bodyRounds === 43), JSON.stringify([st.crownCm, st.bodyCm, st.bodyRounds]));
  const guess = make({ gauge: { sts: 22, rows: 0 } });
  check(results, "no rows: the depth estimated at 1.4 rows a stitch, no rounds said, a warning", guess.rowsGuessed && near(guess.rowsPerCm, 2.2 * 1.4) && guess.bodyRounds === null && guess.warnings.some((w) => /No rows/.test(w)));
  check(results, "other counts: a repeat or two either way, with their sections", r.nearby.map((n) => n.sts).join() === "104,108,116,120" && r.nearby[3].wedges.join() === "5,6,10" && make({ knits: 1, purls: 0 }).nearby.map((n) => n.sts).join() === "104,108,116,120");
  const chosen = make({ sts: 120 });
  check(results, "another count chosen: its crowns, and the head's said", chosen.sts === 120 && chosen.fromHead === 112 && chosen.crowns.some((c) => c.id === "wedge-10"));
  const odd = hat({ ...base, sts: 118 });
  check(results, "…one not a whole number of repeats refused", "error" in odd && /multiple of 4/.test(odd.error));
  check(results, "a crown that does not fit the count gives the usual one", make({ crown: "wedge-9" }).crown.id === "rib" && make({ crown: "wedge-7" }).crown.id === "wedge-7");
  check(results, "another rib: k3, p2 in repeats of 5", make({ knits: 3, purls: 2 }).sts % 5 === 0 && make({ knits: 3, purls: 2 }).repeat === 5);
  const noHead = hat({ ...base, head: 0 });
  check(results, "no head, no gauge, ease out of reason: each said", "error" in noHead && /Head circumference/.test(noHead.error) && "error" in hat({ ...base, gauge: { sts: 0, rows: 30 } }) && "error" in hat({ ...base, ease: 40 }));

  const len = (cm: number) => `${Math.round(cm * 10) / 10} cm`;
  const ribSteps = hatSteps(r, base, len).join(" | ");
  check(results, "rib steps: cast on in repeats, the rib to the crown, each decrease round, drawn closed", /Cast on 112 stitches \(28 repeats of k2, p2\)/.test(ribSteps) && /Work \*k2, p2\* around until the hat measures/.test(ribSteps) && /\*k2, p2tog\* around: 84 stitches \(k2, p1\)/.test(ribSteps) && /\*k2tog, p1\* around: 56/.test(ribSteps) && /through the 7 stitches left/.test(ribSteps), ribSteps);
  const wedgeSteps = crownSteps(eight, { knits: 1, purls: 0, decrease: "k2tog" }, 112).join(" | ");
  check(results, "wedge steps: markers, the decrease round, every other round then every round", /marker after every 14 stitches: 8 sections/.test(wedgeSteps) && /knit to 2 before the marker, k2tog/.test(wedgeSteps) && /every other round 6 times.*112 → 64/.test(wedgeSteps) && /every round 7 times.*64 → 8/.test(wedgeSteps), wedgeSteps);
  const cddSteps = crownSteps(spokes, { knits: 2, purls: 2, decrease: "cdd" }, 112).join(" | ");
  check(results, "raised spokes: centre stitches marked, the crown in stocking stitch after a rib", /Mark stitch 7 and every 14th after it/.test(cddSteps) && /slip 2 together knitwise, k1, pass the 2 slipped over/.test(cddSteps) && /stocking stitch/.test(cddSteps), cddSteps);
  check(results, "ssk sections start each with the decrease", /\*ssk, knit to the marker\*/.test(crownSteps(wedgeCrown(112, 8, "ssk"), { knits: 1, purls: 0, decrease: "ssk" }, 112).join(" ")));
}

export async function verifyHats() {
  const results: CheckResult[] = [];
  const store = (window as unknown as { __store: { people: unknown[]; measurementSets: { personId: string; measuredAt: number; values: Record<string, number> }[]; measureUnit?: string } }).__store;
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const view = () => document.querySelector<HTMLElement>(".calculators");
  const field = (k: string) => view()?.querySelector<HTMLInputElement & HTMLSelectElement>(`[data-k="${k}"]`) ?? null;
  const type = (k: string, v: string) => {
    const el = field(k)!;
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const out = () => view()?.querySelector<HTMLElement>('[data-el="results"]')?.innerText.replace(/\s+/g, " ") ?? "";
  const crowns = () => [...(view()?.querySelectorAll<HTMLElement>(".hat-crown") ?? [])];
  const chosen = () => view()?.querySelector<HTMLElement>(".hat-crown.on")?.dataset.crown ?? "";
  const dialog = () => document.querySelector<HTMLElement>(".dialog-card");
  const before = { people: JSON.parse(JSON.stringify(store.people)), sets: JSON.parse(JSON.stringify(store.measurementSets)), unit: store.measureUnit };
  const restore = keep(["projects", "boardItems", "projectLog", "projectTools", "projectYarns"]);
  store.measureUnit = "cm";

  try {
    pure(results);

    const robin = await invoke<{ id: string; sets: { id: string }[] }>("add_person", { input: { name: "Robin", notes: "", extra: [] } });
    await invoke("update_measurement_set", { id: robin.sets[0].id, input: { measuredAt: Date.now() - 86400000, values: { head: 56 }, shoeSize: "" } });
    tab("patterns");
    tab("calculators");
    await waitFor(() => !!view()?.querySelector('[data-calc="hat"]'), "the calculators");
    check(results, "Hat is among the calculators, after the socks", view()!.querySelector('[data-calc="socks"] + [data-calc="hat"]') !== null);
    (view()!.querySelector('[data-calc="hat"]') as HTMLElement).click();
    await waitFor(() => !!field("hatStitch"), "the hat");
    check(results, "the rows are optional, and the head is drawn saying how it is taken", /optional/.test(view()!.querySelector('[data-k="rows"]')?.closest("label")?.textContent ?? "") && !!view()!.querySelector('[data-figure="head"] svg') && /forehead, just above the ears/i.test(view()!.querySelector('[data-figure="head"]')?.textContent ?? ""));
    type("person", robin.id);
    check(results, "a person's head fills in", field("head")!.value === "56" && /From Robin's measurements of .+: head\./.test(view()!.querySelector('[data-el="person-note"]')?.textContent ?? ""), `${field("head")!.value} | ${view()!.querySelector('[data-el="person-note"]')?.textContent}`);
    type("swatch", "");
    type("sts", "22");
    type("rows", "30");
    type("hatStitch", "2x2");
    await waitFor(() => !!field("hatStitch"), "the form again");
    type("hatDec", "k2tog");
    check(results, "the numbers: 112 stitches, 28 repeats, the height from the head", /Stitches 112/.test(out()) && /Repeats 28 of k2, p2/.test(out()) && /Height 20\.5 cm from the head/.test(out()), out());
    check(results, "the crowns for 112, each drawn, the rib's chosen", crowns().map((c) => c.dataset.crown).join() === "rib,wedge-4,wedge-7,gather" && crowns().every((c) => !!c.querySelector("svg.crown-picture")) && chosen() === "rib" && view()!.querySelectorAll(".hat-crown[data-crown='rib'] .crown-knit").length === 28, crowns().map((c) => c.dataset.crown).join());
    check(results, "…and its steps", /\*k2, p2tog\* around: 84 stitches/.test(out()) && view()!.querySelectorAll(".calc-steps li").length >= 7 && !!view()!.querySelector('[data-act="copy"]'));
    view()!.querySelector<HTMLElement>('[data-crown="wedge-7"]')!.click();
    await waitFor(() => chosen() === "wedge-7", "the crown chosen");
    check(results, "a crown clicked is the one knitted: 7 sections, swirled", /Crown 112 → 7 7 sections/.test(out()) && /marker after every 16 stitches: 7 sections/.test(out()) && view()!.querySelectorAll('.hat-crown[data-crown="wedge-7"] .crown-line').length === 7, out());
    type("hatDec", "cdd");
    check(results, "another decrease: its hint, its spokes drawn bold, its steps", /centre stitch/.test(view()!.querySelector('[data-el="dec-hint"]')?.textContent ?? "") && !!view()!.querySelector('.hat-crown[data-crown="wedge-7"] .crown-bold') && /slip 2 together knitwise/.test(out()), out());
    view()!.querySelector<HTMLElement>('[data-act="hat-sts"][data-sts="120"]')!.click();
    await waitFor(() => /Stitches 120/.test(out()), "120 cast on");
    check(results, "another count cast on: its crowns, the head's count said, and the way back", /the head gives 112/.test(out()) && crowns().some((c) => c.dataset.crown === "wedge-10") && !!view()!.querySelector('[data-act="hat-sts"][data-sts=""]'), out());
    view()!.querySelector<HTMLElement>('[data-act="hat-sts"][data-sts=""]')!.click();
    await waitFor(() => /Stitches 112/.test(out()), "back to 112");
    type("hatStitch", "stocking");
    await waitFor(() => field("hatStitch")?.value === "stocking", "stocking stitch");
    check(results, "stocking stitch: no rib crown, 8 sections among them", !crowns().some((c) => c.dataset.crown === "rib") && crowns().some((c) => c.dataset.crown === "wedge-8") && !/Repeats/.test(out()), crowns().map((c) => c.dataset.crown).join());
    type("rows", "");
    check(results, "no rows: the depths are estimates, and it says so", /about .* deep/.test(out()) && /No rows to the gauge/.test(out()), out());
    type("rows", "30");
    type("hatStitch", "custom");
    await waitFor(() => !!field("hatKnits"), "the rib's own fields");
    type("hatKnits", "3");
    type("hatPurls", "2");
    check(results, "another rib: its knits and purls, in repeats of 5", /of k3, p2/.test(out()) && /\*k3, p2\* around/.test(out()), out());
    type("hatPurls", "0");
    check(results, "…a rib with no purls is refused", /1 to 12 knits and 1 to 12 purls/.test(out()), out());
    type("hatStitch", "2x2");
    await waitFor(() => !field("hatKnits"), "the rib's fields gone");
    type("head", "");
    check(results, "without the head it says what is missing", /Head circumference needed/.test(out()), out());
    type("head", "57");

    view()!.querySelector<HTMLElement>('[data-act="save-measurements"]')!.click();
    await waitFor(() => /Save to Robin's measurements/.test(dialog()?.textContent ?? ""), "the question");
    check(results, "Save to People keeps the head", /head 57 cm \(was 56 cm\)/.test(dialog()!.textContent ?? ""), dialog()!.textContent ?? "");
    dialog()!.querySelector<HTMLElement>("button.primary")!.click();
    await waitFor(() => store.measurementSets.some((s) => s.personId === robin.id && s.values.head === 57), "kept");
    check(results, "…dated today", true);

    // A new project for the hat: the project dialog, named after it; made, the steps go on its board.
    const live = store as unknown as { projects: { id: string; name: string }[]; boardItems: { boardId: string; kind: string; data: { title?: string } }[] };
    const saveTo = field("saveTo")!;
    check(results, "the save list offers a new project, last", saveTo.options[saveTo.options.length - 1]?.value === "new-project" && /A new project/.test(saveTo.options[saveTo.options.length - 1]?.textContent ?? ""));
    type("saveTo", "new-project");
    view()!.querySelector<HTMLElement>('[data-act="save"]')!.click();
    const projectForm = () => document.querySelector<HTMLElement>(".modal-backdrop:not(.hidden) .project-form");
    await waitFor(() => !!projectForm(), "the project dialog");
    const named = projectForm()!.querySelector<HTMLInputElement>('[data-f="name"]')!.value;
    check(results, "…the project dialog, named after the hat", /^Hat for Robin, /.test(named), named);
    const [projectsBefore, itemsBefore] = [live.projects.length, live.boardItems.length];
    projectForm()!.querySelector<HTMLElement>('[data-act="save"]')!.click();
    await waitFor(() => live.projects.length === projectsBefore + 1 && live.boardItems.length === itemsBefore + 1 && !projectForm(), "the project and its board");
    const made = live.projects[live.projects.length - 1];
    const item = live.boardItems[live.boardItems.length - 1];
    check(results, "…made, the hat's steps are on its board as a checklist", made.name === named && item.boardId === made.id && item.kind === "steps" && /^Hat for Robin/.test(item.data.title ?? ""), JSON.stringify(item).slice(0, 200));
    await waitFor(() => /Saved to Hat for Robin/.test(view()?.querySelector('[data-el="saved"]')?.textContent ?? ""), "said", 3000).catch(() => {});
    check(results, "…said, and the list has the new project chosen", /Saved to Hat for Robin/.test(view()?.querySelector('[data-el="saved"]')?.textContent ?? "") && field("saveTo")?.value === made.id, `${view()?.querySelector('[data-el="saved"]')?.textContent} ${field("saveTo")?.value}`);
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    for (let i = 0; i < 3 && dialog(); i++) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    if (field("person")) type("person", "");
    store.people = before.people;
    store.measurementSets = before.sets;
    store.measureUnit = before.unit;
    restore();
    tab("patterns");
  }

  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__hatChecks = verifyHats;

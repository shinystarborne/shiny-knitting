/**
 * Checks for a counter's decreases: which rows they fall on, how many are
 * done and which is next, all from the row counted; the form that sets them
 * (every so many rows, from the next row or after one, so many times or to
 * the last row); the counter lit and the decrease sound heard, once, as the
 * row before one is counted, and neither when counting back; Duplicate; and
 * the picture-in-picture window lit too.
 *
 * Run with the harness open:
 *   window.__decreaseChecks()
 */
import type { Counter, Decreases, Pattern, Project } from "../src/api";
import { PipCounter } from "../src/pip";
import { decreaseSound, isClickMuted, setClickMuted, setDecreaseSound } from "../src/reader/click";
import { decreasePlan, decreaseState, decreaseText, reachedDecrease } from "../src/reader/decreases";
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

const invoke = <T>(cmd: string, args: Record<string, unknown> = {}) =>
  (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<T> } }).__TAURI_INTERNALS__.invoke(cmd, args);

const plan = (every: number, after: number, times = 0): Decreases => ({ every, after, times });
const counter = (current: number, decreases: Decreases, target = 0, more: Partial<Counter> = {}): Counter => ({
  id: "x", patternId: "", projectId: "", name: "Sleeve", target, current, enabled: true, excludedFromTotal: false, position: 0, hotkey: "", decreases, hidden: false, ...more,
});

function pure(results: CheckResult[]): void {
  const sleeve = plan(6, 9, 8);
  const due = Array.from({ length: 70 }, (_, n) => n).filter((n) => decreaseState(counter(n, sleeve))!.due);
  check(results, "every 6 rows after row 9, 8 times: due with rows 9, 15 … 51 counted", due.join() === "9,15,21,27,33,39,45,51", due.join());
  const say = (n: number, d = sleeve, target = 0) => decreaseText(decreaseState(counter(n, d, target))!);
  check(results, "said: the next one, the one due, all done", say(3) === "Next decrease: row 10 · 0 of 8 done" && say(9) === "Row 10: decrease · 1 of 8" && say(10) === "Next decrease: row 16 · 1 of 8 done" && say(52) === "Decreases done: 8", [3, 9, 10, 52].map((n) => say(n)).join(" | "));
  check(results, "no number of times: to the counter's last row", decreaseState(counter(0, plan(6, 9), 60))!.total === 9 && say(57, plan(6, 9), 60) === "Row 58: decrease · 9 of 9" && decreaseState(counter(58, plan(6, 9), 60))!.next === null);
  check(results, "…or on and on, without one", say(9, plan(6, 9)) === "Row 10: decrease · 1" && decreaseState(counter(9999, plan(2, 0)))!.next === 10001);
  check(results, "every row, from the first", say(0, plan(1, 0, 3)) === "Row 1: decrease · 1 of 3" && say(2, plan(1, 0, 3)) === "Row 3: decrease · 3 of 3" && say(3, plan(1, 0, 3)) === "Decreases done: 3");
  check(results, "a counter without decreases has none", decreaseState(counter(5, plan(0, 0))) === null);
  const plans = [decreasePlan(sleeve, 0), decreasePlan(plan(2, 4, 3), 40), decreasePlan(plan(6, 9), 0), decreasePlan(sleeve, 30), decreasePlan(plan(4, 60), 60), decreasePlan(plan(4, 2, 1), 0)];
  check(results, "a plan's rows are said, and what is past the last row", plans.join(" | ") === "Rows 10, 16, 22, 28 … 52 (8 decreases) | Rows 5, 7, 9 (3 decreases) | Rows 10, 16, 22, 28 and so on | Rows 10, 16, 22, 28 (4 decreases; 4 more would come after the last row, 30) | No decreases before the last row, 60 | Row 3 (1 decrease)", plans.join(" | "));
  const at = (n: number) => [counter(n, sleeve)];
  check(results, "the sound: when a count reaches a row before one, not when counting back or standing still", reachedDecrease(at(8), at(9)) && reachedDecrease(at(0), at(9)) && !reachedDecrease(at(9), at(10)) && !reachedDecrease(at(10), at(9)) && !reachedDecrease(at(9), at(9)));
}

export async function verifyDecreases() {
  const results: CheckResult[] = [];
  const store = (window as unknown as { __store: { patterns: Pattern[]; counters: Counter[] } }).__store;
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const page = () => document.querySelector<HTMLElement>(".project-page");
  const card = () => page()?.querySelector<HTMLElement>(".board-item.kind-counter") ?? null;
  const rows = () => [...(card()?.querySelectorAll<HTMLElement>(".counter-row") ?? [])];
  const row = (name: string) => rows().find((r) => r.querySelector(".counter-name")?.textContent === name) ?? null;
  const line = (name: string) => row(name)?.querySelector('[data-el="decrease"]')?.textContent ?? "";
  const count = (name: string) => row(name)?.querySelector(".counter-count")?.textContent?.trim() ?? "";
  const dialog = () => document.querySelector<HTMLElement>(".dialog-card");
  const f = (name: string) => dialog()!.querySelector<HTMLInputElement>(`[data-f="${name}"]`)!;
  const type = (name: string, v: string) => {
    f(name).value = v;
    f(name).dispatchEvent(new Event("input", { bubbles: true }));
  };
  const planLine = () => dialog()!.querySelector('[data-el="plan"]')!.textContent ?? "";
  const confirm = () => dialog()!.querySelector<HTMLElement>("button.primary, button.danger")!.click();
  const press = async (sel: string, times = 1) => {
    for (let i = 0; i < times; i++) {
      card()!.querySelector<HTMLElement>(sel)!.click();
      await wait(45);
    }
  };
  const menu = async (name: string, item: string) => {
    row(name)!.querySelector<HTMLElement>('[data-act="c-menu"]')!.click();
    await waitFor(() => !!document.querySelector(`.card-menu [data-menu="${item}"]`), "the counter's menu");
    document.querySelector<HTMLElement>(`.card-menu [data-menu="${item}"]`)!.click();
  };

  // The clicker is noise; only the decrease sound is made of notes.
  let notes = 0;
  const proto = BaseAudioContext.prototype;
  const make = proto.createOscillator;
  proto.createOscillator = function (this: BaseAudioContext) {
    notes++;
    return make.call(this);
  };
  const heard = () => {
    const n = notes;
    notes = 0;
    return n;
  };
  const muted = isClickMuted();
  const sound = decreaseSound();
  const restore = keep(["counters"]);
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;right:20px;bottom:20px;width:300px;height:190px;z-index:9999";
  let project: Project | null = null;

  try {
    pure(results);
    setClickMuted(true);
    setDecreaseSound("chime");

    const pattern = store.patterns.find((p) => p.format === "pdf")!;
    store.counters = store.counters.filter((c) => c.patternId !== pattern.id);
    project = await invoke<Project>("add_project", { input: { name: "Two sleeves", patternId: pattern.id, notes: "", startedAt: null, toolIds: [], yarns: [] } });
    tab("projects");
    await waitFor(() => !!document.querySelector(".projects"), "the projects");
    document.querySelector(".projects")!.dispatchEvent(new CustomEvent("open-project-page", { bubbles: true, detail: project.id }));
    await waitFor(() => !!page()?.querySelector('.board-tools [data-add="counter"]'), "the project's board");
    (page()!.querySelector('.board-tools [data-add="counter"]') as HTMLElement).click();
    await waitFor(() => !!card()?.querySelector('[data-act="add-counter"]'), "the counter card");

    // Added with its decreases, their rows said as they are typed.
    const add = card()!.querySelector<HTMLElement>('[data-act="add-counter"]')!;
    check(results, "+ Add is there without the gear", getComputedStyle(add).display !== "none");
    add.click();
    await waitFor(() => !!dialog(), "the counter's form");
    type("name", "Sleeve");
    type("rows", "60");
    check(results, "a new counter has no decreases until ticked", dialog()!.querySelector<HTMLElement>('[data-el="dec"]')!.hidden);
    f("on").click();
    check(results, "…they start now, on the next row", !dialog()!.querySelector<HTMLElement>('[data-el="dec"]')!.hidden && f("now").checked && dialog()!.querySelector('[data-el="now"]')!.textContent === "Start now, on row 1");
    confirm();
    await wait(60);
    check(results, "saved without every how many rows: asked, and still open", /Every how many rows/.test(dialog()?.querySelector(".form-error")?.textContent ?? ""));
    type("every", "6");
    type("times", "8");
    const now = planLine();
    type("after", "9");
    check(results, "the rows are said, now or after the row typed", now === "Rows 1, 7, 13, 19 … 43 (8 decreases)" && f("later").checked && planLine() === "Rows 10, 16, 22, 28 … 52 (8 decreases)", `${now} | ${planLine()}`);
    const starts = [...dialog()!.querySelectorAll<HTMLElement>(".counter-form-start label")].map((l) => l.getBoundingClientRect());
    const radios = [f("now"), f("later")].map((r) => r.getBoundingClientRect());
    check(results, "the two starts line up", Math.abs(radios[0].left - radios[1].left) < 1 && radios.every((r, i) => r.left - starts[i].left < 6 && r.width < 24), JSON.stringify(radios.map((r) => [r.left, r.width])));
    confirm();
    await waitFor(() => !!row("Sleeve"), "the counter");
    check(results, "it is on, and says the next one", row("Sleeve")!.classList.contains("on") && line("Sleeve") === "Next decrease: row 10 · 0 of 8 done", line("Sleeve"));
    const marks = [...row("Sleeve")!.querySelectorAll<HTMLElement>(".counter-track i")];
    check(results, "a mark for each decrease on the way to its last row", marks.length === 8 && marks[0].title === "Row 10" && marks[0].classList.contains("next") && Math.abs(parseFloat(marks[0].style.left) - (10 / 60) * 100) < 0.1);

    // Counted up to it: lit and heard as row 9 is counted.
    heard();
    const tall = row("Sleeve")!.offsetHeight;
    await press('[data-act="total-inc"]', 8);
    await waitFor(() => count("Sleeve") === "8 / 60", "row 8");
    check(results, "nothing up to the row before the last one", !row("Sleeve")!.classList.contains("due") && heard() === 0);
    await press('[data-act="total-inc"]');
    await waitFor(() => count("Sleeve") === "9 / 60", "row 9");
    check(results, "row 9 counted: lit, row 10 is a decrease", row("Sleeve")!.classList.contains("due") && line("Sleeve") === "Row 10: decrease · 1 of 8", line("Sleeve"));
    check(results, "…with its sound, though the clicks are off", heard() > 0);
    check(results, "…and nothing on the counter moved", row("Sleeve")!.offsetHeight === tall, `${tall} → ${row("Sleeve")!.offsetHeight}`);
    await press('[data-act="total-inc"]');
    await waitFor(() => count("Sleeve") === "10 / 60", "row 10");
    check(results, "row 10 counted: one done by itself, the next said, no sound", !row("Sleeve")!.classList.contains("due") && line("Sleeve") === "Next decrease: row 16 · 1 of 8 done" && heard() === 0, line("Sleeve"));
    await press('[data-act="total-dec"]');
    await waitFor(() => count("Sleeve") === "9 / 60", "back at row 9");
    check(results, "counted back: lit again, silently", row("Sleeve")!.classList.contains("due") && heard() === 0);

    // Duplicated: the second sleeve.
    await menu("Sleeve", "c-copy");
    await waitFor(() => !!row("Sleeve 2"), "the second sleeve");
    check(results, "Duplicate: the same rows and decreases, from 0, right after it", count("Sleeve 2") === "0 / 60" && line("Sleeve 2") === "Next decrease: row 10 · 0 of 8 done" && rows().indexOf(row("Sleeve 2")!) === rows().indexOf(row("Sleeve")!) + 1, `${count("Sleeve 2")} ${line("Sleeve 2")}`);
    check(results, "…off until its turn", !row("Sleeve 2")!.classList.contains("on") && row("Sleeve")!.classList.contains("on"));
    // Both on and both reaching a decrease: two lit, one sound.
    const second = store.counters.find((c) => c.name === "Sleeve 2")!;
    second.current = 8;
    store.counters.find((c) => c.name === "Sleeve")!.current = 8;
    row("Sleeve 2")!.querySelector<HTMLElement>('[data-act="c-toggle"]')!.click();
    await waitFor(() => row("Sleeve 2")!.classList.contains("on"), "the second one on");
    heard();
    await press('[data-act="total-inc"]');
    await waitFor(() => rows().filter((r) => r.classList.contains("due")).length === 2, "both lit");
    check(results, "both sleeves on: both lit, the sound once", heard() === 2, String(notes));
    row("Sleeve 2")!.querySelector<HTMLElement>('[data-act="c-toggle"]')!.click();
    await waitFor(() => !row("Sleeve 2")!.classList.contains("on"), "the second one off");
    check(results, "one that is off is not lit", !row("Sleeve 2")!.classList.contains("due"));

    // Started now, from the menu, on the row the counter is at.
    await menu("Sleeve", "c-decreases");
    await waitFor(() => !!dialog(), "the form on its decreases");
    check(results, "Decreases… opens as it was set, at every how many rows", f("every").value === "6" && f("times").value === "8" && f("after").value === "9" && f("later").checked && document.activeElement === f("every"));
    type("every", "2");
    type("times", "");
    f("now").click();
    check(results, "…start now: from the next row, to the last one", planLine() === "Rows 10, 12, 14, 16 … 60 (26 decreases)", planLine());
    confirm();
    await waitFor(() => /of 26/.test(line("Sleeve")), "the new decreases");
    check(results, "…and it is due at once", row("Sleeve")!.classList.contains("due") && line("Sleeve") === "Row 10: decrease · 1 of 26", line("Sleeve"));
    check(results, "the other sleeve keeps its own", line("Sleeve 2") === "Row 10: decrease · 1 of 8", line("Sleeve 2"));

    // The sound's own switch.
    setDecreaseSound("off");
    await press('[data-act="total-dec"]');
    heard();
    await press('[data-act="total-inc"]');
    await waitFor(() => row("Sleeve")!.classList.contains("due"), "lit without the sound");
    check(results, "the decrease sound off: lit, not heard", heard() === 0);
    const pick = card()!.querySelector<HTMLSelectElement>('[data-el="decrease-pick"]')!;
    pick.value = "bell";
    pick.dispatchEvent(new Event("change", { bubbles: true }));
    check(results, "a sound picked is heard and kept", heard() > 0 && decreaseSound() === "bell");

    // The small window.
    document.body.append(box);
    const pip = new PipCounter(box, pattern.id, project.id);
    await pip.mount();
    const small = () => box.querySelector('[data-el="counters"]')?.textContent ?? "";
    check(results, "picture in picture: all of it lit, and which", box.classList.contains("pip-due") && small() === "Decrease: Sleeve, row 10", small());
    await pip.press(1);
    check(results, "…back to the counts after it, no sound", !box.classList.contains("pip-due") && small() === "Sleeve 10/60" && heard() === 0, small());
    await pip.press(1);
    check(results, "…and heard there as the next is reached", box.classList.contains("pip-due") && heard() > 0);

    // Reset starts them again; Remove asks when something is counted.
    await waitFor(() => count("Sleeve") === "11 / 60", "the page to hear of it");
    check(results, "the page follows the small window", row("Sleeve")!.classList.contains("due"));
    await menu("Sleeve", "c-reset");
    await waitFor(() => count("Sleeve") === "0 / 60", "the reset");
    check(results, "reset, the decreases start again", line("Sleeve") === "Next decrease: row 10 · 0 of 26 done", line("Sleeve"));
    await menu("Sleeve", "c-del");
    await waitFor(() => !row("Sleeve"), "the removal");
    check(results, "nothing counted: removed without a question", !dialog());
    await menu("Sleeve 2", "c-del");
    await waitFor(() => !!dialog(), "the question");
    check(results, "with a count: asked first, naming it", /Remove “Sleeve 2”\? Its count, 9,/.test(dialog()!.textContent ?? ""), dialog()!.textContent ?? "");
    confirm();
    await waitFor(() => !row("Sleeve 2"), "the second removal");
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.stack ?? err));
  } finally {
    proto.createOscillator = make;
    setClickMuted(muted);
    setDecreaseSound(sound);
    box.remove();
    for (let i = 0; i < 3 && dialog(); i++) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    tab("patterns");
    if (project) await invoke("delete_project", { id: project.id }).catch(() => {});
    restore();
  }
  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((x) => `${x.name}${x.detail ? ` (${x.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__decreaseChecks = verifyDecreases;

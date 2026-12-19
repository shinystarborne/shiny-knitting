/**
 * Checks for the row counter in picture in picture: ⧉ on a project's
 * counter opens it where it was last; the small counter (mounted here in a
 * box, as its window has it) shows the project, the total and the counters
 * that are on; its key and buttons count, and the project's page shows it,
 * and the other way round; the timer hears its rows; ⏸ gives the key back,
 * and a key another program holds is said; its keys chosen under the
 * counter's ⚙, Page Down allowed and a typing key asked about first.
 *
 * Run with the harness open:
 *   window.__pipChecks()
 */
import type { Pattern, Project } from "../src/api";
import { PIP_BOUNDS_KEY, PipCounter } from "../src/pip";

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

function check(results: CheckResult[], name: string, condition: unknown, detail = ""): void {
  results.push({ name, ok: !!condition, detail: condition ? "" : detail });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(pred: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await wait(40);
  }
}

const invoke = <T>(cmd: string, args: Record<string, unknown> = {}) =>
  (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<T> } }).__TAURI_INTERNALS__.invoke(cmd, args);

interface PipStore {
  open: boolean;
  listening: boolean;
  patternId: string;
  projectId: string | null;
  bounds: unknown;
}

export async function verifyPip() {
  const results: CheckResult[] = [];
  const w = window as unknown as Record<string, unknown> & { __store: { patterns: Pattern[]; pip?: PipStore; pipKeys?: unknown } };
  const store = w.__store;
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const page = () => document.querySelector<HTMLElement>(".project-page");
  const card = () => page()?.querySelector<HTMLElement>(".board-item.kind-counter") ?? null;
  const pageTotal = () => card()?.querySelector('[data-el="total"]')?.textContent?.trim() ?? "";
  const dialog = () => document.querySelector<HTMLElement>(".dialog-card");
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;right:20px;bottom:20px;width:280px;height:170px;z-index:9999";
  const pip = (sel: string) => box.querySelector<HTMLElement>(sel);
  const pipTotal = () => pip('[data-el="total"]')?.textContent ?? "";
  const pipKey = (which: string) => (w.__pipKey as (k: string) => Promise<void>)(which);
  const keyLine = () => pip('[data-el="key"]')?.textContent ?? "";
  const press = (code: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key: code, code, bubbles: true, cancelable: true }));
  const savedBounds = localStorage.getItem(PIP_BOUNDS_KEY);
  const ids: string[] = [];

  try {
    const pattern = store.patterns.find((p) => p.format === "pdf")!;
    const knitted = await invoke<Project>("add_project", { input: { name: "Counted from afar", patternId: pattern.id, notes: "", startedAt: null, toolIds: [], yarns: [] } });
    ids.push(knitted.id);
    localStorage.removeItem(`auto-timer:last-count:${knitted.id}`);
    tab("projects");
    await waitFor(() => !!document.querySelector(".projects"), "the projects");
    document.querySelector(".projects")!.dispatchEvent(new CustomEvent("open-project-page", { bubbles: true, detail: knitted.id }));
    await waitFor(() => !!page()?.querySelector('.board-tools [data-add="counter"]'), "the project's board");
    (page()!.querySelector('.board-tools [data-add="counter"]') as HTMLElement).click();
    await waitFor(() => !!card()?.querySelector('[data-act="pip"]'), "the counter card");

    const open = card()!.querySelector<HTMLElement>('[data-act="pip"]')!;
    check(results, "⧉ on the counter, with the settings shut", getComputedStyle(open).display !== "none");
    localStorage.setItem(PIP_BOUNDS_KEY, JSON.stringify({ x: 1500, y: 700, width: 300, height: 180 }));
    open.click();
    await waitFor(() => !!store.pip?.open, "the window asked for");
    check(results, "…opens this project's counter in picture in picture, where it was last", store.pip!.patternId === pattern.id && store.pip!.projectId === knitted.id && JSON.stringify(store.pip!.bounds) === JSON.stringify({ x: 1500, y: 700, width: 300, height: 180 }), JSON.stringify(store.pip));

    // The window's page, as it is there.
    document.body.appendChild(box);
    const counter = new PipCounter(box, pattern.id, knitted.id);
    await counter.mount();
    await waitFor(() => pip('[data-el="name"]')?.textContent === "Counted from afar", "the name");
    check(results, "the small counter: the project's name, the total, its key", pipTotal() === "0" && keyLine() === "Num + counts · Num − back", `${pipTotal()} | ${keyLine()}`);
    check(results, "…dragged by its top bar", pip(".pip-head")?.hasAttribute("data-tauri-drag-region") && pip(".pip-name")?.hasAttribute("data-tauri-drag-region"));

    await pipKey("up");
    await pipKey("up");
    check(results, "its key counts: twice is 2", pipTotal() === "2", pipTotal());
    await waitFor(() => pageTotal() === "2", "the page to follow", 3000).catch(() => {});
    check(results, "…and the project's page shows it", pageTotal() === "2", pageTotal());
    check(results, "…a row knitted, for the timer", localStorage.getItem(`auto-timer:last-count:${knitted.id}`) !== null);
    await pipKey("down");
    await waitFor(() => pageTotal() === "1", "the page to follow", 3000).catch(() => {});
    check(results, "the down key counts back, here and there", pipTotal() === "1" && pageTotal() === "1", `${pipTotal()} / ${pageTotal()}`);
    await Promise.all([counter.press(1), counter.press(1), counter.press(1)]);
    check(results, "three presses at once are three rows, in order", pipTotal() === "4", pipTotal());

    await invoke("add_counter", { patternId: pattern.id, projectId: knitted.id, input: { name: "Sleeve", target: 40, enabled: true, excludedFromTotal: false } });
    card()!.querySelector<HTMLElement>('[data-act="total-inc"]')!.click();
    await waitFor(() => pipTotal() === "5", "the small counter to follow", 3000).catch(() => {});
    check(results, "counted on the page: the small counter follows, with the counters that are on", pipTotal() === "5" && /Sleeve 1\/40/.test(pip('[data-el="counters"]')?.textContent ?? ""), `${pipTotal()} | ${pip('[data-el="counters"]')?.textContent}`);
    pip('[data-act="inc"]')!.click();
    await waitFor(() => pageTotal() === "6", "the page", 3000).catch(() => {});
    check(results, "its + counts too", pipTotal() === "6" && pageTotal() === "6", `${pipTotal()} / ${pageTotal()}`);

    pip('[data-act="listen"]')!.click();
    await waitFor(() => /^Paused/.test(keyLine()), "paused", 3000).catch(() => {});
    check(results, "⏸ gives the key back, and says so", !store.pip!.listening && keyLine() === "Paused: Num + goes to other programs" && pip('[data-act="listen"]')!.textContent === "▶", keyLine());
    w.__pipTaken = ["up"];
    pip('[data-act="listen"]')!.click();
    await waitFor(() => /in use/.test(keyLine()), "taken", 3000).catch(() => {});
    check(results, "a key another program holds is said", keyLine() === "Num + is in use by another program. Keys: the counter's ⚙.", keyLine());
    w.__pipTaken = undefined;

    // Its keys, under the counter's gear.
    card()!.querySelector<HTMLElement>('[data-act="settings"]')!.click();
    const chip = (which: string) => card()!.querySelector<HTMLElement>(`[data-act="pip-key-${which}"]`)!;
    check(results, "the counter's ⚙ has the picture-in-picture keys", chip("up").textContent === "Num +" && chip("down").textContent === "Num −", `${chip("up").textContent} ${chip("down").textContent}`);
    chip("up").click();
    await waitFor(() => !!document.querySelector(".key-capture"), "the key asked for");
    press("PageDown");
    await waitFor(() => chip("up").textContent === "Page Down", "saved", 3000).catch(() => {});
    check(results, "Page Down can be its key (a clicker sends it)", chip("up").textContent === "Page Down" && JSON.stringify(store.pipKeys) === JSON.stringify({ up: "PageDown", down: "NumpadSubtract" }), JSON.stringify(store.pipKeys));
    chip("down").click();
    await waitFor(() => !!document.querySelector(".key-capture"), "the key asked for");
    press("KeyJ");
    await waitFor(() => !!dialog() && /can't be typed/.test(dialog()!.textContent ?? ""), "the question", 3000).catch(() => {});
    check(results, "a typing key is asked about first: it can't be typed elsewhere", /J can't be typed in any other program/.test(dialog()?.textContent ?? ""), dialog()?.textContent ?? "no question");
    [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Cancel")?.click();
    await wait(200);
    check(results, "…and left as it was, not used", chip("down").textContent === "Num −");
    chip("down").click();
    await waitFor(() => !!document.querySelector(".key-capture"), "the key asked for");
    [...document.querySelectorAll<HTMLButtonElement>(".key-capture button")].find((b) => b.textContent === "Clear")!.click();
    await waitFor(() => chip("down").textContent === "None", "cleared", 3000).catch(() => {});
    check(results, "count down may have no key", chip("down").textContent === "None", chip("down").textContent ?? "");

    pip('[data-act="close"]')!.click();
    await waitFor(() => !store.pip!.open, "closed", 3000).catch(() => {});
    check(results, "✕ closes it", !store.pip!.open);
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    w.__pipTaken = undefined;
    delete w.__pipKey;
    delete store.pipKeys;
    delete store.pip;
    box.remove();
    if (savedBounds === null) localStorage.removeItem(PIP_BOUNDS_KEY);
    else localStorage.setItem(PIP_BOUNDS_KEY, savedBounds);
    for (let i = 0; i < 3 && dialog(); i++) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    for (const id of ids) await invoke("delete_project", { id }).catch(() => {});
    tab("patterns");
  }
  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__pipChecks = verifyPip;

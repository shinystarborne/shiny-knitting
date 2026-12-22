/**
 * Checks for the row counter in picture in picture: ⧉ on a project's
 * counter opens it where it was last; the small counter (mounted here in a
 * box, as its window has it) shows the project, the total and the counters
 * that are on, and when it last counted; the counter's own keys (count up,
 * count down, a counter's key and Shift with it) count there, and the
 * project's page shows it, and the other way round; the timer hears its rows;
 * keys changed under the counter's ⚙ are taken anew; ⏸ gives the keys back,
 * and a key another program holds, or one Windows can't be asked for, is said.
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
  paused: boolean;
  patternId: string;
  projectId: string | null;
  bounds: unknown;
  relistens: number;
}

export async function verifyPip() {
  const results: CheckResult[] = [];
  const w = window as unknown as Record<string, unknown> & { __store: { patterns: Pattern[]; pip?: PipStore; countKeys?: unknown } };
  const store = w.__store;
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const page = () => document.querySelector<HTMLElement>(".project-page");
  const card = () => page()?.querySelector<HTMLElement>(".board-item.kind-counter") ?? null;
  const pageTotal = () => card()?.querySelector('[data-el="total"]')?.textContent?.trim() ?? "";
  const dialog = () => document.querySelector<HTMLElement>(".dialog-card");
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;right:20px;bottom:20px;width:280px;height:190px;z-index:9999";
  const pip = (sel: string) => box.querySelector<HTMLElement>(sel);
  const pipTotal = () => pip('[data-el="total"]')?.textContent ?? "";
  const pipKey = (id: number) => (w.__pipKey as (k: number) => Promise<void>)(id);
  const keyLine = () => pip('[data-el="key"]')?.textContent ?? "";
  const since = () => pip('[data-el="since"]');
  const counterLine = () => pip('[data-el="counters"]')?.textContent ?? "";
  const press = (code: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key: code, code, bubbles: true, cancelable: true }));
  const relisten = async () => {
    pip('[data-act="listen"]')!.click();
    await waitFor(() => !!store.pip?.paused, "paused", 3000).catch(() => {});
    await wait(50);
    pip('[data-act="listen"]')!.click();
    await waitFor(() => !store.pip?.paused, "listening", 3000).catch(() => {});
    await wait(100);
  };
  const savedBounds = localStorage.getItem(PIP_BOUNDS_KEY);
  const savedKeys = store.countKeys;
  const ids: string[] = [];

  try {
    const pattern = store.patterns.find((p) => p.format === "pdf")!;
    const knitted = await invoke<Project>("add_project", { input: { name: "Counted from afar", patternId: pattern.id, notes: "", startedAt: null, toolIds: [], yarns: [] } });
    ids.push(knitted.id);
    delete store.countKeys;
    localStorage.removeItem(`auto-timer:last-count:${knitted.id}`);
    const lastKey = `counter:last-count:${pattern.id}:${knitted.id}`;
    localStorage.removeItem(lastKey);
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
    check(results, "the small counter: the project's name, the total, and the counter's own keys (J and K)", pipTotal() === "0" && keyLine() === "J counts · K back", `${pipTotal()} | ${keyLine()}`);
    check(results, "…no Last counted line before anything is counted", since()?.hidden === true);
    check(results, "…dragged by its top bar", pip(".pip-head")?.hasAttribute("data-tauri-drag-region") && pip(".pip-name")?.hasAttribute("data-tauri-drag-region"));

    await pipKey(1);
    await pipKey(1);
    check(results, "the count up key counts there: twice is 2", pipTotal() === "2", pipTotal());
    check(results, "…and it says when: Last counted just now", since()?.hidden === false && since()!.textContent === "Last counted just now", since()?.textContent ?? "");
    await waitFor(() => pageTotal() === "2", "the page to follow", 3000).catch(() => {});
    check(results, "…and the project's page shows it", pageTotal() === "2", pageTotal());
    check(results, "…a row knitted, for the timer", localStorage.getItem(`auto-timer:last-count:${knitted.id}`) !== null);
    await pipKey(2);
    await waitFor(() => pageTotal() === "1", "the page to follow", 3000).catch(() => {});
    check(results, "the count down key counts back, here and there", pipTotal() === "1" && pageTotal() === "1", `${pipTotal()} / ${pageTotal()}`);
    await Promise.all([counter.press(1), counter.press(1), counter.press(1)]);
    check(results, "three presses at once are three rows, in order", pipTotal() === "4", pipTotal());

    localStorage.setItem(lastKey, String(Date.now() - 95_000));
    await waitFor(() => since()!.textContent === "Last counted 1 minute ago", "the line to tick", 2500).catch(() => {});
    check(results, "Last counted goes up by itself", since()!.textContent === "Last counted 1 minute ago", since()!.textContent ?? "");

    const sleeve = await invoke<{ id: string }>("add_counter", { patternId: pattern.id, projectId: knitted.id, input: { name: "Sleeve", target: 40, enabled: true, excludedFromTotal: false } });
    card()!.querySelector<HTMLElement>('[data-act="total-inc"]')!.click();
    await waitFor(() => pipTotal() === "5", "the small counter to follow", 3000).catch(() => {});
    check(results, "counted on the page: the small counter follows, with the counters that are on", pipTotal() === "5" && /Sleeve 1\/40/.test(counterLine()), `${pipTotal()} | ${counterLine()}`);
    check(results, "…and Last counted with it", since()!.textContent === "Last counted just now", since()!.textContent ?? "");
    pip('[data-act="inc"]')!.click();
    await waitFor(() => pageTotal() === "6", "the page", 3000).catch(() => {});
    check(results, "its + counts too", pipTotal() === "6" && pageTotal() === "6", `${pipTotal()} / ${pageTotal()}`);

    // A counter given its own key, in its ⋯: taken for the small window too.
    card()!.querySelector<HTMLElement>('[data-act="settings"]')!.click();
    check(results, "no keys of its own under the ⚙ any more: the counter's are used", !card()!.querySelector('[data-act^="pip-key"]'));
    const more = () => card()!.querySelector<HTMLElement>(`.counter-row[data-id="${sleeve.id}"] [data-act="c-menu"]`);
    await waitFor(() => !!more(), "the Sleeve's menu");
    more()!.click();
    await waitFor(() => !!document.querySelector('.card-menu [data-menu="c-key"]'), "its Key");
    document.querySelector<HTMLElement>('.card-menu [data-menu="c-key"]')!.click();
    await waitFor(() => !!document.querySelector(".key-capture"), "the key asked for");
    press("KeyS");
    await waitFor(() => keyLine() === "J counts · K back · S Sleeve", "the key taken", 3000).catch(() => {});
    check(results, "a counter's key chosen on the page: taken anew, and named", store.pip!.relistens === 1 && keyLine() === "J counts · K back · S Sleeve", `${store.pip!.relistens} | ${keyLine()}`);
    const sKey = counter["status"]!.keys.find((k) => k.code === "KeyS" && !k.shift)!;
    const shiftS = counter["status"]!.keys.find((k) => k.code === "KeyS" && k.shift)!;
    localStorage.removeItem(`auto-timer:last-count:${knitted.id}`);
    await pipKey(sKey.id);
    await pipKey(sKey.id);
    check(results, "its key counts that counter alone, like its +", /Sleeve 4\/40/.test(counterLine()), counterLine());
    await waitFor(() => localStorage.getItem(`auto-timer:last-count:${knitted.id}`) !== null, "the timer to hear it", 3000).catch(() => {});
    check(results, "…knitting, for the timer", localStorage.getItem(`auto-timer:last-count:${knitted.id}`) !== null);
    await pipKey(shiftS.id);
    await waitFor(() => /Sleeve 3\/40/.test(card()?.textContent ?? ""), "the page", 3000).catch(() => {});
    check(results, "…Shift with it counts it down, and the page shows it", /Sleeve 3\/40/.test(counterLine()) && /3\s*\/\s*40/.test(card()!.textContent ?? ""), `${counterLine()} | ${card()!.textContent}`);

    card()!.querySelector<HTMLElement>('[data-act="key-up"]')!.click();
    await waitFor(() => !!document.querySelector(".key-capture"), "the key asked for");
    press("KeyN");
    await waitFor(() => keyLine().startsWith("N counts"), "the key taken", 3000).catch(() => {});
    check(results, "a new count up key: taken anew", store.pip!.relistens === 2 && keyLine() === "N counts · K back · S Sleeve", `${store.pip!.relistens} | ${keyLine()}`);

    pip('[data-act="listen"]')!.click();
    await waitFor(() => /^Paused/.test(keyLine()), "paused", 3000).catch(() => {});
    check(results, "⏸ gives the keys back, and says which", store.pip!.paused && keyLine() === "Paused: N, K and S go to other programs" && pip('[data-act="listen"]')!.textContent === "▶", keyLine());
    pip('[data-act="listen"]')!.click();
    await waitFor(() => !/^Paused/.test(keyLine()), "listening", 3000).catch(() => {});
    check(results, "▶ takes them again", !store.pip!.paused && keyLine() === "N counts · K back · S Sleeve" && pip('[data-act="listen"]')!.textContent === "⏸", keyLine());

    w.__pipTaken = ["KeyK"];
    await relisten();
    check(results, "a key another program holds is said", keyLine() === "K is in use by another program. Keys: the counter's ⚙.", keyLine());
    w.__pipTaken = undefined;
    w.__pipUnknown = ["KeyS"];
    await relisten();
    check(results, "a key Windows can't be asked for is said", keyLine() === "S can't count from other programs. Keys: the counter's ⚙.", keyLine());
    w.__pipUnknown = undefined;

    pip('[data-act="close"]')!.click();
    await waitFor(() => !store.pip!.open, "closed", 3000).catch(() => {});
    check(results, "✕ closes it", !store.pip!.open);
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    w.__pipTaken = undefined;
    w.__pipUnknown = undefined;
    delete w.__pipKey;
    delete store.pip;
    if (savedKeys === undefined) delete store.countKeys;
    else store.countKeys = savedKeys;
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

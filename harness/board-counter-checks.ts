/**
 * Checks for the row counter on a project's board, put there if wanted: none
 * by itself, and none on the side; the Counter button putting it there,
 * unfolded; counting there, and kept when the board is drawn again or the
 * page opened again; removed like any card, and the count keys then left
 * alone; and a project with no pattern counting all the same, its count
 * going on with a pattern put on and back when taken off. Under the
 * total, "Last counted 30 seconds ago", going up from the last count.
 *
 * Run with the harness open:
 *   window.__boardCounterChecks()
 */
import type { BoardItem, Pattern, Project } from "../src/api";
import { sinceLabel } from "../src/reader/last-count";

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

export async function verifyBoardCounter() {
  const results: CheckResult[] = [];
  const store = (window as unknown as { __store: { boardItems: BoardItem[]; patterns: Pattern[] } }).__store;
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const page = () => document.querySelector<HTMLElement>(".project-page");
  const dialog = () => document.querySelector<HTMLElement>(".dialog-card");
  const card = () => page()?.querySelector<HTMLElement>(".board-item.kind-counter") ?? null;
  const total = () => page()?.querySelector('.project-counter [data-el="total"]')?.textContent?.trim() ?? "";
  const addCounter = () => (page()!.querySelector('.board-tools [data-add="counter"]') as HTMLElement).click();
  const ids: string[] = [];
  const open = async (id: string) => {
    tab("projects");
    await waitFor(() => !!document.querySelector(".projects"), "the projects");
    document.querySelector(".projects")!.dispatchEvent(new CustomEvent("open-project-page", { bubbles: true, detail: id }));
    await waitFor(() => !!page()?.querySelector('.board-tools [data-add="counter"]'), "the project's board");
    await wait(300);
  };
  try {
    const pattern = store.patterns.find((p) => p.format === "pdf")!;
    const knitted = await invoke<Project>("add_project", { input: { name: "Counted if wanted", patternId: pattern.id, notes: "", startedAt: null, toolIds: [], yarns: [] } });
    ids.push(knitted.id);
    // The stub gives the same ids on every load, and the last count is kept in
    // the browser: one from an earlier run in this profile is not this one's.
    for (const k of Object.keys(localStorage)) if (k.startsWith("counter:last-count:") && k.endsWith(`:${knitted.id}`)) localStorage.removeItem(k);
    await open(knitted.id);
    check(results, "no counter by itself: not on the board, not on the side", !card() && !page()!.querySelector(".project-side .project-counter") && !store.boardItems.some((i) => i.boardId === knitted.id && i.kind === "counter"));

    // Counted with the keys, there is nothing to count: they are left alone.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", code: "ArrowUp", bubbles: true }));
    await wait(400);
    check(results, "…and the count keys are left alone", total() === "0" || total() === "", total());

    addCounter();
    await waitFor(() => !!card()?.querySelector(".project-counter"), "the counter card");
    const shown = (sel: string) => {
      const el = card()?.querySelector<HTMLElement>(sel);
      return !!el && getComputedStyle(el).display !== "none";
    };
    const since = () => card()?.querySelector<HTMLElement>(".counter-since")?.textContent?.trim() ?? "";
    check(results, "nothing counted yet: no Last counted line", !shown(".counter-since"), since());
    check(results, "Counter puts it on the board: the counts and their − and +, + Add, the rest under a gear", shown('[data-act="total-inc"]') && shown('[data-act="total-dec"]') && shown('[data-act="settings"]') && !shown(".quick") && !shown('[data-act="sound"]') && shown('[data-act="add-counter"]') && !shown(".counter-keys") && !card()!.querySelector('[data-act="collapse"]'));
    card()!.querySelector<HTMLElement>('[data-act="settings"]')!.click();
    await wait(100);
    check(results, "…the gear shows the settings", shown(".quick") && shown('[data-act="sound"]') && shown(".counter-keys"));
    card()!.querySelector<HTMLElement>('[data-act="settings"]')!.click();
    await wait(100);
    check(results, "…and hides them again", !shown(".quick") && !shown(".counter-keys"));

    // Sized: what is in it is sized with it.
    const fit = () => card()!.querySelector<HTMLElement>(".board-fit")!;
    const zoom = () => Number(fit().style.zoom || 1);
    card()!.style.width = "150px";
    card()!.style.height = "160px";
    await wait(300);
    const small = zoom();
    const fits = fit().getBoundingClientRect().height <= card()!.getBoundingClientRect().height + 1 && fit().getBoundingClientRect().width <= card()!.getBoundingClientRect().width + 1;
    card()!.style.width = "560px";
    card()!.style.height = "800px";
    await wait(300);
    const [inside, around] = [fit().getBoundingClientRect(), card()!.getBoundingClientRect()];
    const fills = inside.height <= around.height + 1 && inside.width <= around.width + 1 && Math.min(around.height - inside.height, around.width - inside.width) < 12;
    check(results, "a small counter card is all there, smaller; a big one bigger, filled", small < 0.6 && fits && zoom() > 1 && fills, `${small} ${fits} ${zoom()} ${fills}`);
    card()!.style.width = "320px";
    card()!.style.height = "440px";
    await wait(200);
    addCounter();
    await wait(200);
    check(results, "…one: Counter again picks it", page()!.querySelectorAll(".board-item.kind-counter").length === 1);

    card()!.querySelector<HTMLElement>('[data-act="total-inc"]')!.click();
    card()!.querySelector<HTMLElement>('[data-act="total-inc"]')!.click();
    await waitFor(() => total() === "2", "counted", 5000).catch(() => {});
    check(results, "it counts there", total() === "2", total());
    check(results, "…and says when, under the total, with the settings shut", shown(".counter-since") && /^Last counted (just now|1 second ago)$/.test(since()), since());
    await waitFor(() => /^Last counted [2-5] seconds ago$/.test(since()), "the line to go up", 6000).catch(() => {});
    check(results, "…going up from the count", /^Last counted [2-5] seconds ago$/.test(since()), since());
    check(
      results,
      "how long ago, in words",
      sinceLabel(400) === "just now" && sinceLabel(1000) === "1 second ago" && sinceLabel(30_000) === "30 seconds ago" &&
        sinceLabel(60_000) === "1 minute ago" && sinceLabel(150_000) === "2 minutes ago" && sinceLabel(3 * 3600_000 + 59 * 60_000) === "3 hours ago" &&
        sinceLabel(30 * 3600_000) === "yesterday" && sinceLabel(4 * 86400_000) === "4 days ago",
    );

    (page()!.querySelector('.board-tools [data-add="note"]') as HTMLElement).click();
    await waitFor(() => !!page()!.querySelector(".board-item.kind-note"), "the note");
    await wait(200);
    check(results, "…kept in its card when the board is drawn again", !!card()?.querySelector(".project-counter") && total() === "2", total());

    await open(knitted.id);
    await waitFor(() => !!card()?.querySelector(".project-counter") && total() === "2", "the count again", 5000).catch(() => {});
    check(results, "opened again: there, the count kept", !!card()?.querySelector(".project-counter") && total() === "2", total());
    check(results, "…and when it was last counted", /^Last counted \d+ seconds ago$/.test(since()), since());

    // Removed like any card.
    card()!.querySelector<HTMLElement>('[data-act="remove"]')!.click();
    await waitFor(() => !!dialog(), "the question");
    dialog()!.querySelector<HTMLElement>("button.danger, button.primary")!.click();
    await waitFor(() => !card(), "removed", 5000).catch(() => {});
    check(results, "its ✕ takes it off the board", !card() && !store.boardItems.some((i) => i.boardId === knitted.id && i.kind === "counter"));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", code: "ArrowUp", bubbles: true }));
    await wait(400);
    check(results, "…the count kept, and the keys left alone again", total() === "2", total());

    // No pattern: it counts all the same, for the project.
    const bare = await invoke<Project>("add_project", { input: { name: "Not yet a pattern", patternId: null, notes: "", startedAt: null, toolIds: [], yarns: [] } });
    ids.push(bare.id);
    await open(bare.id);
    addCounter();
    await waitFor(() => !!card()?.querySelector(".project-counter"), "the counter card", 5000).catch(() => {});
    check(results, "a project with no pattern has a counter too", !!card()?.querySelector(".project-counter") && !dialog(), dialog()?.textContent ?? "no card");
    for (let i = 0; i < 3; i++) card()!.querySelector<HTMLElement>('[data-act="total-inc"]')!.click();
    await waitFor(() => total() === "3", "counted without a pattern", 5000).catch(() => {});
    const progress = (patternId: string) => invoke<{ totalRows: number }>("get_progress", { patternId, projectId: bare.id });
    check(results, "…counting the project's own rows", total() === "3" && (await progress("")).totalRows === 3, total());

    // Its picture in picture open, then a pattern chosen: the count goes on with it, and the window with it.
    card()!.querySelector<HTMLElement>('[data-act="settings"]')!.click();
    await wait(100);
    card()!.querySelector<HTMLElement>('[data-act="pip"]')!.click();
    await waitFor(() => (store as unknown as { pip?: { open: boolean } }).pip?.open === true, "the picture in picture", 3000).catch(() => {});
    const pip = () => (store as unknown as { pip?: { open: boolean; patternId: string; projectId: string } }).pip;
    check(results, "…its picture in picture opens, for the project", pip()?.open === true && pip()?.patternId === "" && pip()?.projectId === bare.id, JSON.stringify(pip()));
    const choose = page()!.querySelector<HTMLInputElement>('.project-side [data-f="pattern"]')!;
    choose.value = pattern.id;
    choose.dispatchEvent(new Event("change", { bubbles: true }));
    await waitFor(() => total() === "3" && !!card()?.querySelector(".project-counter") && pip()?.patternId === pattern.id, "the pattern on", 5000).catch(() => {});
    check(results, "a pattern put on: the rows counted go on with it", (await progress(pattern.id)).totalRows === 3 && total() === "3", `${total()} ${(await progress(pattern.id)).totalRows}`);
    check(results, "…and the picture in picture counts for it", pip()?.open === true && pip()?.patternId === pattern.id && pip()?.projectId === bare.id, JSON.stringify(pip()));
    card()!.querySelector<HTMLElement>('[data-act="total-inc"]')!.click();
    await waitFor(() => total() === "4", "counted with the pattern", 5000).catch(() => {});
    const off = page()!.querySelector<HTMLInputElement>('.project-side [data-f="pattern"]')!;
    off.value = "";
    off.dispatchEvent(new Event("change", { bubbles: true }));
    await waitFor(() => total() === "4" && pip()?.patternId === "", "the pattern off", 5000).catch(() => {});
    check(results, "taken off again: the count stays with the project", (await progress("")).totalRows === 4 && total() === "4", total());
    await invoke("close_counter_pip");
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    for (let i = 0; i < 3 && dialog(); i++) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    for (const id of ids) await invoke("delete_project", { id }).catch(() => {});
    tab("patterns");
  }
  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__boardCounterChecks = verifyBoardCounter;

/**
 * Checks for choosing a project's needles and hooks: the search (a number a
 * size in mm or a length in cm, words anything said about it), the Kind and
 * System choices narrowing the list, and a cable's connector size and length, each tool a button that puts it on, the
 * arrow keys only moving between them, and what is typed staying while
 * pieces are added.
 *
 * Run with the harness open:
 *   window.__toolPickerChecks()
 */
import type { Tool } from "../src/api";
import { NO_PICKER_FILTER, pickerMatches, systemOf } from "../src/views/tool-filter";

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

const tool = (fields: Partial<Tool>): Tool =>
  ({ id: "x", kind: "circular", sizeMm: 0, lengthCm: 0, cableCm: 0, cableSize: "", connector: "", adapterTo: "", brand: "", material: "", projectId: null, projectName: "", notes: "", addedAt: 0, uses: [], ...fields }) as Tool;

const any = NO_PICKER_FILTER;

function pure(results: CheckResult[]): void {
  const circ = tool({ kind: "circular", sizeMm: 3, cableCm: 40, brand: "ChiaoGoo" });
  const m = (t: Tool, search: string) => pickerMatches(t, { ...any, search });
  check(results, "a number typed is a size or a length, whole: 4 is not a 3 mm on a 40 cm cable, 40 is", !m(circ, "4") && m(circ, "40") && m(circ, "3"));
  check(results, "…with mm only a size, with cm only a length", !m(circ, "40mm") && m(circ, "40cm") && m(circ, "3mm") && !m(circ, "3cm"));
  check(results, "…a decimal comma too, and two numbers both: 3,5 mm on 80 cm", m(tool({ sizeMm: 3.5, cableCm: 80 }), "3,5 80") && !m(tool({ sizeMm: 3.5, cableCm: 60 }), "3,5 80"));
  check(results, "words: the kind as written short (dpn), the brand, the material", m(tool({ kind: "dpn", sizeMm: 2 }), "dpn") && m(circ, "chiao") && m(tool({ material: "bamboo" }), "bamboo") && !m(circ, "bamboo"));
  const lotus = tool({ kind: "cable", cableCm: 60, brand: "Lotus Yarns" });
  check(results, "a Lotus Yarns cable is ChiaoGoo's system, found by either name", systemOf(lotus) === "chiaogoo" && m(lotus, "chiaogoo") && m(lotus, "lotus"));
  check(results, "a fixed circular or a hook has no system, whatever its brand", systemOf(circ) === "" && systemOf(tool({ kind: "hook", brand: "KnitPro" })) === "");
  const small60 = tool({ kind: "cable", cableCm: 60, cableSize: "small" });
  check(results, "a connector size chosen: tips and cables of it", pickerMatches(small60, { ...any, cableSize: "small" }) && !pickerMatches(small60, { ...any, cableSize: "large" }) && pickerMatches(tool({ kind: "tips", sizeMm: 4, cableSize: "small" }), { ...any, cableSize: "small" }));
  check(results, "a cable length chosen: cables and fixed circulars of it, not tips 60 long", pickerMatches(small60, { ...any, length: "60" }) && pickerMatches(tool({ kind: "circular", sizeMm: 4, cableCm: 60 }), { ...any, length: "60" }) && !pickerMatches(tool({ kind: "dpn", sizeMm: 2, lengthCm: 60 }), { ...any, length: "60" }) && !pickerMatches(small60, { ...any, length: "80" }));
  check(results, "the kind and system chosen narrow too", pickerMatches(lotus, { ...any, system: "chiaogoo" }) && !pickerMatches(circ, { ...any, system: "chiaogoo" }) && !pickerMatches(lotus, { ...any, kind: "tips" }));
}

export async function verifyToolPicker() {
  const results: CheckResult[] = [];
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const modal = () => document.querySelector<HTMLElement>(".modal-backdrop:not(.hidden) .modal");
  const picker = () => modal()!.querySelector<HTMLElement>('[data-el="tools"]')!;
  const shown = () => [...picker().querySelectorAll<HTMLElement>('[data-el="tool-options"] [data-act="tool-use"]')].map((b) => b.dataset.id!);
  const onIt = () => picker().querySelector(".tool-list")?.textContent ?? "";
  const find = () => picker().querySelector<HTMLInputElement>('[data-el="tool-find"]')!;
  const search = (text: string) => {
    find().value = text;
    find().dispatchEvent(new Event("input", { bubbles: true }));
  };
  const chip = (act: string, value: string) => picker().querySelector<HTMLElement>(`[data-act="${act}"][data-value="${value}"]`);
  const key = (el: HTMLElement, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const made: string[] = [];
  let projectId = "";

  try {
    pure(results);

    const add = async (input: Partial<Tool>) => {
      const t = await invoke<Tool>("add_tool", { input: { sizeMm: 0, lengthCm: 0, cableCm: 0, cableSize: "", material: "", notes: "", projectId: null, ...input } });
      made.push(t.id);
      return t;
    };
    const fixed = await add({ kind: "circular", sizeMm: 4.5, cableCm: 80, brand: "Pickerbrand" });
    const tips = await add({ kind: "tips", sizeMm: 4.5, cableSize: "small", brand: "ChiaoGoo" });
    const knitpro = await add({ kind: "cable", cableCm: 80, brand: "KnitPro" });
    const lotus = await add({ kind: "cable", cableCm: 60, cableSize: "small", brand: "Lotus Yarns" });
    const hook = await add({ kind: "hook", sizeMm: 4.5, lengthCm: 15, brand: "Pickerbrand" });

    projectId = (await invoke<{ id: string }>("add_project", { input: { name: "Picker shawl", patternId: null, notes: "", startedAt: null, toolIds: [], yarns: [] } })).id;
    tab("projects");
    await waitFor(() => !!document.querySelector(".projects"), "the projects");
    document.querySelector(".projects")!.dispatchEvent(new CustomEvent("edit-project", { bubbles: true, detail: projectId }));
    await waitFor(() => !!modal()?.querySelector('[data-el="tool-find"]'), "the project's needles");

    const all = shown();
    check(results, "the project's needles to add: a search, and every tool a button", [fixed, tips, knitpro, lotus, hook].every((t) => all.includes(t.id)) && !picker().querySelector('select[data-el="tool-add"]'), all.join());
    check(results, "…Kind and System to narrow by, All chosen", !!chip("tool-kind", "cable") && !!chip("tool-system", "chiaogoo") && chip("tool-kind", "")?.getAttribute("aria-pressed") === "true");

    search("4.5");
    let now = shown();
    check(results, "4.5 typed: the 4.5 mm needle, tips and hook, not the cables", [fixed.id, tips.id, hook.id].every((id) => now.includes(id)) && !now.includes(knitpro.id) && !now.includes(lotus.id), now.join());
    check(results, "…saying how many of all are shown", /of \d+ shown/.test(picker().querySelector('[data-el="tool-count"]')?.textContent ?? ""));
    const first = picker().querySelector<HTMLElement>('[data-el="tool-options"] [data-act="tool-use"]')!;
    key(find(), "ArrowDown");
    check(results, "the down arrow goes from the search into the list", document.activeElement === first);
    key(first, "ArrowDown");
    check(results, "…and down it, putting nothing on the project", document.activeElement !== first && (document.activeElement as HTMLElement)?.dataset.act === "tool-use" && !onIt());
    key(document.activeElement as HTMLElement, "ArrowUp");
    key(first, "ArrowUp");
    check(results, "…and up from the first, back to the search", document.activeElement === find());

    search("4.5 80");
    check(results, "4.5 80: only the 4.5 mm on an 80 cm cable", shown().join() === fixed.id, shown().join());
    key(find(), "Enter");
    await waitFor(() => onIt().includes("Pickerbrand"), "the needle on the project");
    check(results, "Enter takes the only match onto the project", /4\.5 mm circular needle, 80 cm/.test(onIt()), onIt());
    check(results, "…the search kept, and back in it", find().value === "4.5 80" && document.activeElement === find());
    check(results, "…now nothing else matches, and it says so", !shown().length && /Nothing matches/.test(picker().querySelector('[data-el="tool-options"]')?.textContent ?? ""));

    (picker().querySelector('[data-act="tool-clear"]') as HTMLElement).click();
    check(results, "Show all clears the search", find().value === "" && !picker().querySelector('[data-el="tool-count"]') && shown().includes(knitpro.id));
    chip("tool-system", "chiaogoo")!.click();
    now = shown();
    check(results, "ChiaoGoo / Lotus chosen: its tips and the Lotus cable, not KnitPro's, the fixed needle nor the hook", now.includes(tips.id) && now.includes(lotus.id) && !now.includes(knitpro.id) && !now.includes(hook.id), now.join());
    check(results, "…the choice shown as chosen", chip("tool-system", "chiaogoo")?.getAttribute("aria-pressed") === "true");
    chip("tool-kind", "cable")!.click();
    now = shown();
    check(results, "…and Cables with it: the Lotus cable, not the tips", now.includes(lotus.id) && !now.includes(tips.id), now.join());
    chip("tool-kind", "")!.click();
    chip("tool-system", "")!.click();

    check(results, "Connector and Cable rows: the sizes and lengths there are", !!chip("tool-connector", "small") && !!chip("tool-length", "60") && !!chip("tool-length", "80") && !chip("tool-length", "15"));
    chip("tool-connector", "small")!.click();
    now = shown();
    check(results, "Small chosen: the small tips and the small Lotus cable, not the KnitPro cable whose size is not said", now.includes(tips.id) && now.includes(lotus.id) && !now.includes(knitpro.id) && !now.includes(hook.id), now.join());
    chip("tool-connector", "")!.click();
    chip("tool-length", "80")!.click();
    now = shown();
    check(results, "80 cm chosen: the 80 cm cable, not the 60 cm one nor the tips", now.includes(knitpro.id) && !now.includes(lotus.id) && !now.includes(tips.id), now.join());
    chip("tool-length", "")!.click();

    picker().querySelector<HTMLElement>(`[data-act="tool-use"][data-id="${tips.id}"]`)!.click();
    await waitFor(() => /ChiaoGoo/.test(onIt()), "the tips on the project");
    now = shown();
    check(results, "ChiaoGoo tips on it: the KnitPro cable no longer offered, the Lotus one is", !now.includes(knitpro.id) && now.includes(lotus.id) && !!picker().querySelector('[data-el="tool-unfit"]'), now.join());

    modal()!.querySelector<HTMLElement>('[data-act="cancel"]')?.click();
    await waitFor(() => !modal(), "the form closed");
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    modal()?.querySelector<HTMLElement>('[data-act="cancel"]')?.click();
    if (projectId) await invoke("delete_project", { id: projectId }).catch(() => {});
    for (const id of made) await invoke("delete_tool", { id }).catch(() => {});
    tab("patterns");
  }

  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__toolPickerChecks = verifyToolPicker;

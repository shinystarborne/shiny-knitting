/**
 * Checks for the Needles & hooks page's groups and its cable filters: the
 * cards grouped by kind (the order things go on a project) or by system
 * (each system's pieces, then those of no known system, then fixed needles
 * and hooks), or in one grid; each group folding away under its heading,
 * which says how many it holds and how many are free, folded groups and the
 * grouping kept; cable lengths as a filter, cables and circulars alike; and
 * the System filter knowing a piece's system from its brand, as the picker
 * does.
 *
 * The suite puts the seed's six tools in place for its run (t5's system
 * left for its brand to say) and the stub's own back after.
 *
 * Run with the harness open:
 *   window.__toolGroupChecks()
 */
import type { Tool } from "../src/api";
import { filterTools, groupTools, toolFacets } from "../src/views/tool-filter";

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

const ids = (list: { id: string }[]) => list.map((t) => t.id).join(",");

/** The seed: t1 DPN 2.5, t2 circular 4 (80 cm, in use), t3 circular 4 (40 cm), t4 hook 5, t5 ChiaoGoo tips (brand only), t6 ChiaoGoo cable 60 cm. */
function pure(results: CheckResult[], tools: Tool[]): void {
  const byKind = groupTools(tools, "kind");
  check(results, "by kind: in the order things go on a project, empty kinds left out", byKind.map((g) => g.key).join() === "kind:circular,kind:tips,kind:cable,kind:dpn,kind:hook", byKind.map((g) => g.key).join());
  check(results, "…named as a pile of them is", byKind.map((g) => g.label).join("|") === "Circular needles|Interchangeable tips|Interchangeable cables|Double-pointed needles|Crochet hooks", byKind.map((g) => g.label).join("|"));
  const circ = byKind[0];
  check(results, "…a group by size, then cable length; with how many are free", ids(circ.tools) === "t3,t2" && circ.free === 1, `${ids(circ.tools)} ${circ.free}`);
  const bySystem = groupTools(tools, "system");
  check(results, "by system: ChiaoGoo's pieces (the tips known by their brand), then fixed needles and hooks", bySystem.map((g) => g.key).join() === "system:chiaogoo,system:fixed" && ids(bySystem[0].tools) === "t6,t5" && ids(bySystem[1].tools) === "t1,t3,t2,t4", bySystem.map((g) => `${g.key}:${ids(g.tools)}`).join(" "));
  const unknown = groupTools([...tools, { ...tools.find((t) => t.id === "t6")!, id: "x", brand: "Somebody", connector: "" }], "system");
  check(results, "…a piece of no known system in a group of its own", unknown.some((g) => g.key === "system:unknown" && ids(g.tools) === "x"));
  const one = groupTools(tools, "none");
  check(results, "none: one unnamed group, as they came", one.length === 1 && one[0].label === "" && one[0].tools.length === tools.length);
  check(results, "nothing to group: no groups", groupTools([], "kind").length === 0 && groupTools([], "none").length === 0);

  const facets = toolFacets(tools);
  check(results, "cable lengths owned, shortest first, cables and circulars alike", facets.length.map((f) => `${f.label}:${f.count}`).join() === "40 cm:1,60 cm:1,80 cm:1", JSON.stringify(facets.length));
  check(results, "…filtering by them", ids(filterTools(tools, { length: ["80"] })) === "t2" && ids(filterTools(tools, { length: ["60", "40"] })) === "t3,t6", ids(filterTools(tools, { length: ["60", "40"] })));
  check(results, "the System filter knows the tips by their brand", ids(filterTools(tools, { connector: ["chiaogoo"] })) === "t5,t6" && facets.connector.find((f) => f.key === "chiaogoo")?.count === 2, `${ids(filterTools(tools, { connector: ["chiaogoo"] }))} ${JSON.stringify(facets.connector)}`);
}

export async function verifyToolGroups() {
  const results: CheckResult[] = [];
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const page = () => document.querySelector<HTMLElement>(".tools");
  const cards = () => [...(page()?.querySelectorAll<HTMLElement>(".tool-card") ?? [])];
  const heads = () => [...(page()?.querySelectorAll<HTMLElement>(".tool-group-head") ?? [])];
  const head = (key: string) => page()?.querySelector<HTMLElement>(`.tool-group-head[data-key="${key}"]`) ?? null;
  const names = () => heads().map((h) => h.querySelector(".tool-group-name")?.textContent).join("|");
  const groupBy = () => page()!.querySelector<HTMLSelectElement>('[data-el="group-by"]')!;
  const choose = (v: string) => {
    groupBy().value = v;
    groupBy().dispatchEvent(new Event("change", { bubbles: true }));
  };
  const tick = (group: string, value: string, on = true) => {
    const box = page()!.querySelector<HTMLInputElement>(`input[data-filter="${group}"][value="${value}"]`)!;
    box.checked = on;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const saved = { by: localStorage.getItem("tools:group-by"), folded: localStorage.getItem("tools:folded") };
  // Other suites add tools as they go: this one works on the seed alone, and
  // puts the rest back after.
  type Link = { projectId: string; toolId: string; addedAt: number; releasedAt: number | null };
  const store = (window as unknown as { __store: { tools: Tool[]; projectTools: Link[] } }).__store;
  const allTools = store.tools;
  const allLinks = store.projectTools;

  try {
    const seed = ["t1", "t2", "t3", "t4", "t5", "t6"];
    const base = { kind: "circular", sizeMm: 0, lengthCm: 0, cableCm: 0, cableSize: "", brand: "", material: "", notes: "", addedAt: Date.now(), connector: "", adapterTo: "" };
    store.tools = [
      { ...base, id: "t1", kind: "dpn", sizeMm: 2.5, lengthCm: 20, brand: "HiyaHiya", material: "metal" },
      { ...base, id: "t2", kind: "circular", sizeMm: 4, cableCm: 80, brand: "ChiaoGoo", material: "metal" },
      { ...base, id: "t3", kind: "circular", sizeMm: 4, cableCm: 40, brand: "Addi", material: "bamboo" },
      { ...base, id: "t4", kind: "hook", sizeMm: 5, lengthCm: 15, brand: "Clover", material: "aluminium" },
      { ...base, id: "t5", kind: "tips", sizeMm: 3.5, lengthCm: 13, cableSize: "small", brand: "chiaogoo", material: "metal" },
      { ...base, id: "t6", kind: "cable", cableCm: 60, cableSize: "small", brand: "ChiaoGoo", connector: "chiaogoo" },
    ] as unknown as Tool[];
    store.projectTools = [
      { projectId: "pr1", toolId: "t1", addedAt: Date.now(), releasedAt: null },
      { projectId: "pr2", toolId: "t2", addedAt: Date.now(), releasedAt: null },
    ];
    const listed = await (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string) => Promise<Tool[]> } }).__TAURI_INTERNALS__.invoke("list_tools");
    const tools = seed.map((id) => listed.find((t) => t.id === id)).filter((t): t is Tool => !!t);
    check(results, "the seed is there to work on", tools.length === seed.length, ids(listed));
    pure(results, tools);

    localStorage.removeItem("tools:group-by");
    localStorage.removeItem("tools:folded");
    tab("tools");
    await waitFor(() => cards().length === tools.length, "the cards");
    check(results, "the page groups by kind to start with", groupBy().value === "kind" && names() === "Circular needles|Interchangeable tips|Interchangeable cables|Double-pointed needles|Crochet hooks", names());
    check(results, "…each heading saying how many, and how many are free", /2 · 1 free/.test(head("kind:circular")!.textContent ?? "") && /1 · all free/.test(head("kind:tips")!.textContent ?? "") && /1 · none free/.test(head("kind:dpn")!.textContent ?? ""), heads().map((h) => h.textContent?.replace(/\s+/g, " ").trim()).join(" | "));
    check(results, "…the cards under their heading", [...page()!.querySelectorAll<HTMLElement>('.tool-grid[data-key="kind:circular"] .tool-card')].map((c) => c.dataset.open).join() === "t3,t2");

    head("kind:circular")!.click();
    await waitFor(() => head("kind:circular")?.getAttribute("aria-expanded") === "false", "folded");
    check(results, "a heading clicked folds its group away", cards().length === tools.length - 2 && !page()!.querySelector('.tool-grid[data-key="kind:circular"]') && head("kind:circular")!.textContent!.includes("▸"));
    check(results, "…kept", JSON.parse(localStorage.getItem("tools:folded") ?? "[]").includes("kind:circular"));
    tab("patterns");
    tab("tools");
    await waitFor(() => !!head("kind:circular"), "the page again");
    check(results, "…and still folded when the tab is opened again", head("kind:circular")!.getAttribute("aria-expanded") === "false" && cards().length === tools.length - 2);
    page()!.querySelector<HTMLInputElement>(".search")!.value = "chiaogoo";
    page()!.querySelector<HTMLInputElement>(".search")!.dispatchEvent(new Event("input", { bubbles: true }));
    check(results, "a search: only the groups with something found, a folded one saying how many", names() === "Circular needles|Interchangeable tips|Interchangeable cables" && /1 · none free/.test(head("kind:circular")!.textContent ?? ""), `${names()} | ${head("kind:circular")?.textContent}`);
    page()!.querySelector<HTMLInputElement>(".search")!.value = "";
    page()!.querySelector<HTMLInputElement>(".search")!.dispatchEvent(new Event("input", { bubbles: true }));
    head("kind:circular")!.click();
    await waitFor(() => cards().length === tools.length, "unfolded");
    check(results, "clicked again, it opens", head("kind:circular")!.getAttribute("aria-expanded") === "true" && !JSON.parse(localStorage.getItem("tools:folded") ?? "[]").includes("kind:circular"));

    choose("system");
    check(results, "by system: ChiaoGoo's pieces, then fixed needles and hooks", names() === "ChiaoGoo / Lotus Yarns|Fixed needles and hooks" && localStorage.getItem("tools:group-by") === "system", names());
    choose("none");
    check(results, "none: one grid, no headings", heads().length === 0 && page()!.querySelectorAll(".tool-grid").length === 1 && cards().length === tools.length);
    choose("kind");

    check(results, "Cable length among the filters, the lengths owned", [...page()!.querySelectorAll<HTMLInputElement>('input[data-filter="length"]')].map((i) => i.value).join() === "40,60,80");
    tick("length", "80");
    check(results, "…ticked: only that length", cards().map((c) => c.dataset.open).join() === "t2", cards().map((c) => c.dataset.open).join());
    tick("length", "60");
    check(results, "…two ticked: either, a cable and a circular", cards().map((c) => c.dataset.open).sort().join() === "t2,t6" && names() === "Circular needles|Interchangeable cables", names());
    tick("length", "80", false);
    tick("length", "60", false);
    tick("connector", "chiaogoo");
    check(results, "the System filter shows the tips known by their brand", cards().map((c) => c.dataset.open).sort().join() === "t5,t6", cards().map((c) => c.dataset.open).join());
    tick("connector", "chiaogoo", false);
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    store.tools = allTools;
    store.projectTools = allLinks;
    if (saved.by === null) localStorage.removeItem("tools:group-by");
    else localStorage.setItem("tools:group-by", saved.by);
    if (saved.folded === null) localStorage.removeItem("tools:folded");
    else localStorage.setItem("tools:folded", saved.folded);
    (document.querySelector('.tools [data-act="clear"]') as HTMLElement | null)?.click();
    tab("patterns");
  }

  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__toolGroupChecks = verifyToolGroups;

/**
 * Checks for the highlight line's direction, on the pattern beside a
 * project's board, where the line and the counter are: counting a row steps
 * the line down the page for written instructions, and up it for a chart,
 * which is read from the bottom row up.
 *
 * Run with the harness open:
 *   window.__chartLineChecks()
 */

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

type Highlight = { enabled: boolean; readsUp?: boolean; thickness: number; offsetY: number; animate: boolean };

export async function verifyChartLine() {
  const results: CheckResult[] = [];
  const store = (window as unknown as { __store: { highlights: Map<string, Highlight> } }).__store;
  const tab = (name: string) => (document.querySelector(`.tab-bar [data-tab="${name}"]`) as HTMLElement).click();
  const line = () => document.querySelector<HTMLElement>(".project-page .highlight-line");
  const top = () => Number.parseFloat(line()?.style.top || "0");
  const scroller = () => document.querySelector<HTMLElement>(".project-page .doc-scroller")!;
  const press = () => scroller().dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "j", bubbles: true, cancelable: true }));
  const pattern = "p1";
  const saved = { ...store.highlights.get(pattern)! };
  let projectId = "";

  const open = async (readsUp: boolean) => {
    // Halfway down, a 20 px row, no animation: one press is one clear step either way.
    store.highlights.set(pattern, { ...saved, enabled: true, readsUp, thickness: 20, offsetY: 0.5, animate: false });
    tab("patterns");
    tab("projects");
    await waitFor(() => !!document.querySelector(`.projects .project-card[data-open="${projectId}"]`), "the projects");
    (document.querySelector(`.projects .project-card[data-open="${projectId}"]`) as HTMLElement).click();
    await waitFor(() => !!line() && top() > 0 && !!document.querySelector(".project-page .project-counter"), "the line beside the board");
    await wait(300);
  };

  try {
    projectId = (await invoke<{ id: string }>("add_project", { input: { name: "Chart jumper", patternId: pattern, notes: "", startedAt: null, toolIds: [], yarns: [] } })).id;
    await open(false);
    const before = top();
    press();
    await waitFor(() => top() !== before, "the line to move");
    check(results, "for written instructions, counting a row steps the line down the page", top() > before, `${before} → ${top()}`);

    await open(true);
    const start = top();
    press();
    await waitFor(() => top() !== start, "the line to move");
    check(results, "for a chart, counting a row steps the line up the page, as a chart is read", top() < start, `${start} → ${top()}`);
    const panelBox = () => document.querySelector<HTMLInputElement>('.project-page [data-f="readsUp"]');
    check(results, "the line's settings say so: Rows go up the page (a chart)", !panelBox() || panelBox()!.checked, "the box is unticked");

    // Every count moves it, whatever counted: the counter's own + and −, its keys.
    const counterBtn = (act: string) => document.querySelector<HTMLElement>(`.project-page .project-counter [data-act="${act}"]`)!;
    const total = () => document.querySelector(".project-page .project-counter [data-el=\"total\"]")?.textContent ?? "";
    await open(false);
    let at = top();
    let count = total();
    counterBtn("total-inc").click();
    await waitFor(() => top() !== at, "the line to move with +");
    check(results, "the counter's + moves the line a row, as the count key does", top() > at && total() !== count, `${at} → ${top()}`);
    at = top();
    counterBtn("total-dec").click();
    await waitFor(() => top() !== at, "the line to move back with −");
    check(results, "…its − moves it back", top() < at, `${at} → ${top()}`);
    at = top();
    count = total();
    scroller().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true, cancelable: true }));
    await waitFor(() => total() !== count, "the arrow to count");
    await wait(100);
    check(results, "…the arrow key that counts moves it too", top() > at, `${at} → ${top()}`);
    at = top();
    count = total();
    scroller().dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "J", shiftKey: true, bubbles: true, cancelable: true }));
    await waitFor(() => total() !== count, "Shift+J to count");
    await wait(150);
    check(results, "…Shift with the count key counts without moving it", top() === at, `${at} → ${top()}`);
    count = total();
    scroller().dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "j", altKey: true, bubbles: true, cancelable: true }));
    await waitFor(() => top() !== at, "Alt+J to move the line");
    await wait(150);
    check(results, "…Alt with it moves it without counting", total() === count, `${count} → ${total()}`);

    // A click in the pattern is the pattern's: the line stays on its row.
    at = top();
    const sr = scroller().getBoundingClientRect();
    scroller().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: sr.left + 50, clientY: sr.top + 30 }));
    await wait(100);
    check(results, "a click in the pattern leaves the line where it is", top() === at, `${at} → ${top()}`);
    // The grip, clicked, readies it: then a click puts it there.
    const grip = document.querySelector<HTMLElement>(".project-page .highlight-grip")!;
    grip.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 9, clientY: 10 }));
    grip.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 9, clientY: 10 }));
    check(results, "…a click on its grip readies it", !!document.querySelector(".project-page .highlight-line.ready"));
    scroller().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: sr.left + 50, clientY: sr.top + 30 }));
    await wait(100);
    check(results, "…and the next click in the pattern puts it there, once", Math.abs(top() - scroller().scrollTop - 30) <= 2 && !document.querySelector(".project-page .highlight-line.ready"), `${top() - scroller().scrollTop}`);

    // On the page: scrolled away, it stays on its row; a count brings it back.
    const onPage = top();
    scroller().scrollTop += 700;
    await wait(100);
    check(results, "scrolled away to check something, the line stays on its row of the page", top() === onPage);
    counterBtn("total-inc").click();
    await waitFor(() => top() !== onPage, "the line to move");
    await wait(200);
    const vt = top() - scroller().scrollTop;
    check(results, "…the next count brings it back into view, a row on", vt >= 0 && vt < scroller().clientHeight, `${vt}`);

    // A wider pane (another display, the pane dragged wider): the same place on its page.
    const page1 = () => document.querySelector<HTMLElement>(".project-page .pdf-page")!;
    const share = () => (line()!.getBoundingClientRect().top - page1().getBoundingClientRect().top) / page1().getBoundingClientRect().height;
    const shareBefore = share();
    const main = document.querySelector<HTMLElement>(".project-page .project-main")!;
    const widthBefore = main.style.getPropertyValue("--pattern-width");
    main.style.setProperty("--pattern-width", `${Number.parseInt(widthBefore || "500", 10) + 200}px`);
    window.dispatchEvent(new Event("resize"));
    await wait(1200);
    check(results, "the pane made wider, the line keeps its place on the page", Math.abs(share() - shareBefore) < 0.004, `${shareBefore} → ${share()}`);
    main.style.setProperty("--pattern-width", widthBefore);
    window.dispatchEvent(new Event("resize"));
    await wait(800);

    // Made narrower and taller by its corner, then moved across by its grip.
    const lr = () => line()!.getBoundingClientRect();
    const sizer = document.querySelector<HTMLElement>(".project-page .highlight-size")!;
    const w0 = lr().width;
    const h0 = lr().height;
    const sz = sizer.getBoundingClientRect();
    sizer.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 12, clientX: sz.left + 5, clientY: sz.top + 5 }));
    sizer.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 12, clientX: lr().right - 100, clientY: lr().bottom + 6 }));
    sizer.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 12, clientX: lr().right - 100, clientY: lr().bottom + 6 }));
    await wait(100);
    check(results, "its corner makes it narrower (as wide as the chart) and taller", lr().width < w0 - 80 && lr().height > h0 + 3, `${w0} × ${h0} → ${lr().width} × ${lr().height}`);
    const gripAt = grip.getBoundingClientRect();
    const left0 = lr().left;
    grip.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 11, clientX: gripAt.left + 5, clientY: gripAt.top + 5 }));
    grip.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 11, clientX: gripAt.left + 65, clientY: gripAt.top + 5 }));
    grip.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 11, clientX: gripAt.left + 65, clientY: gripAt.top + 5 }));
    await wait(100);
    check(results, "…and its grip moves it across, not only up and down", Math.abs(lr().left - left0 - 60) <= 3, `${left0} → ${lr().left}`);
    const kept = store.highlights.get(pattern)! as Highlight & { boxX?: number; boxW?: number; page?: number };
    check(results, "…kept as its page and its box there", (kept.page ?? 0) >= 1 && (kept.boxW ?? 1) < 0.9, JSON.stringify({ page: kept.page, boxW: kept.boxW }));

    // Easy to see and to take hold of: solid beside a see-through line, and what is under the pointer there.
    const tall = document.querySelector<HTMLElement>(".project-page .highlight-tall")!;
    const band = document.querySelector<HTMLElement>(".project-page .highlight-band")!;
    const middle = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const reached = (el: HTMLElement) => {
      const at = middle(el);
      return el.contains(document.elementFromPoint(at.x, at.y));
    };
    scroller().scrollTop = top() - 150;
    await wait(150);
    check(results, "its handles are solid, however see-through the line is", getComputedStyle(line()!).opacity === "1" && Number(getComputedStyle(band).opacity) < 1, `${getComputedStyle(line()!).opacity}, ${getComputedStyle(band).opacity}`);
    check(results, "…and nothing lies over them", reached(grip) && reached(sizer) && reached(tall), `${reached(grip)}, ${reached(sizer)}, ${reached(tall)}`);

    const drag = (el: HTMLElement, dx: number, dy: number) => {
      const from = middle(el);
      const send = (type: string, x: number, y: number) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 13, clientX: x, clientY: y }));
      send("pointerdown", from.x, from.y);
      send("pointermove", from.x + dx, from.y + dy);
      send("pointerup", from.x + dx, from.y + dy);
    };
    const w1 = lr().width;
    const h1 = lr().height;
    drag(tall, 40, 15);
    await wait(100);
    check(results, "the up-and-down handle makes it taller by as much as it is dragged, and no wider", Math.abs(lr().height - h1 - 15) <= 0.5 && Math.abs(lr().width - w1) <= 0.5, `${w1} × ${h1} → ${lr().width} × ${lr().height}`);

    // Its height in the settings: as dragged, and set there to the pixel.
    document.querySelector<HTMLElement>('.project-page [data-act="highlight-cfg"]')!.click();
    const field = (kind: string) => document.querySelector<HTMLInputElement>(`.project-page [data-line-height="${kind}"]`)!;
    check(results, "its settings have its height, as dragged", Math.abs(Number(field("number").value) - lr().height) <= 0.06, `${field("number").value}, ${lr().height}`);
    const hint = document.querySelector<HTMLElement>(".project-page .highlight-panel .hint")!;
    check(results, "…and what each handle does, wrapped to be read whole", hint.scrollWidth <= hint.clientWidth && hint.textContent!.includes("↕"), `${hint.scrollWidth} in ${hint.clientWidth}`);
    field("number").value = "20.5";
    field("number").dispatchEvent(new Event("input", { bubbles: true }));
    field("number").dispatchEvent(new Event("change", { bubbles: true }));
    check(results, "…a number there sets it, the slider going with it", Math.abs(lr().height - 20.5) <= 0.1 && field("range").value === "20.5", `${lr().height}, ${field("range").value}`);
    const keptHeight = () => ((store.highlights.get(pattern) as Highlight & { boxH?: number }).boxH ?? 0) * page1().getBoundingClientRect().height;
    await waitFor(() => Math.abs(keptHeight() - 20.5) <= 0.1, "the line's height to be kept", 3000);
    check(results, "…and it is kept", true);
    document.querySelector<HTMLElement>('.project-page [data-act="close-panel"]')!.click();

    // As wide as the page, there is no room to move it across: its left end moves in.
    document.querySelector<HTMLElement>('.project-page [data-act="line-full"]')!.click();
    await wait(50);
    const full = { left: lr().left, right: lr().right, top: lr().top };
    drag(grip, 5, 30);
    await wait(100);
    check(results, "as wide as the page, it is dragged down, a little sideways not counting", Math.abs(lr().top - full.top - 30) <= 1 && Math.abs(lr().left - full.left) <= 0.5 && Math.abs(lr().right - full.right) <= 0.5, `${full.left}, ${full.top} → ${lr().left}, ${lr().top}`);
    drag(grip, 80, 0);
    await wait(100);
    check(results, "…and dragged across its left end moves in, to where the chart starts", Math.abs(lr().left - full.left - 80) <= 2 && Math.abs(lr().right - full.right) <= 1, `${full.left}–${full.right} → ${lr().left}–${lr().right}`);

    // Across a page zoomed wider than the pane: the ends out of view, the handles not.
    document.querySelector<HTMLElement>('.project-page [data-act="line-full"]')!.click();
    for (let i = 0; i < 4; i++) document.querySelector<HTMLElement>('.project-page .project-pattern [data-act="zoom-in"]')!.click();
    await waitFor(() => lr().width > scroller().clientWidth + 60, "the page zoomed in");
    await wait(300);
    const within = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const s = scroller().getBoundingClientRect();
      return r.left >= s.left && r.right <= s.left + scroller().clientWidth;
    };
    scroller().scrollLeft = 0;
    await wait(150);
    check(results, "zoomed in, the page can be scrolled to its left edge", page1().getBoundingClientRect().left >= scroller().getBoundingClientRect().left, `${page1().getBoundingClientRect().left}, ${scroller().getBoundingClientRect().left}`);
    const atLeft = within(tall);
    scroller().scrollLeft = (scroller().scrollWidth - scroller().clientWidth) / 2;
    await wait(150);
    check(results, "zoomed in on a line as wide as the page, the handles that move it and change its height stay in view", atLeft && within(tall) && within(grip), `${atLeft}, ${within(tall)}, ${within(grip)}`);
    const gripLeft = grip.getBoundingClientRect().left;
    drag(grip, 60, 0);
    await wait(100);
    check(results, "…and its left end comes to the grip dragged across, from out of view", Math.abs(lr().left - (gripLeft + 60 + 14)) <= 2, `${gripLeft} → ${lr().left}`);
    document.querySelector<HTMLElement>('.project-page .project-pattern [data-act="zoom-fit"]')!.click();
    await waitFor(() => lr().width <= scroller().clientWidth, "the page fitted again");
    await wait(300);

    // Put away and shown again, the pattern is where the knitting is: the same spot under the line.
    for (let i = 0; i < 12; i++) counterBtn("total-inc").click();
    await wait(600);
    const spot = top();
    document.querySelector<HTMLElement>('.project-page [data-pane="close"]')!.click();
    await waitFor(() => !document.querySelector(".project-page .doc-scroller"), "the pattern put away");
    document.querySelector<HTMLElement>('.project-page [data-act="show-pattern"]')!.click();
    await waitFor(() => !!line() && !!document.querySelector(".project-page .doc-scroller"), "the pattern again");
    await wait(1200);
    const back = top();
    const inView = () => top() - scroller().scrollTop >= 0 && top() - scroller().scrollTop < scroller().clientHeight;
    check(results, "hidden and shown again, the line is on its row, and in view", Math.abs(back - spot) <= 3 && inView(), `${spot} → ${back}`);

    // Minimised and shown again: the same, and rows counted meanwhile moved on from there.
    const spot2 = top();
    const rowPx = line()!.getBoundingClientRect().height;
    document.querySelector<HTMLElement>('.project-page [data-pane="min"]')!.click();
    await waitFor(() => !scroller().clientHeight, "the pattern minimised");
    counterBtn("total-inc").click();
    counterBtn("total-inc").click();
    await wait(300);
    document.querySelector<HTMLElement>('.project-page [data-pane="restore"]')!.click();
    await waitFor(() => !!scroller().clientHeight, "the pattern shown again");
    await wait(1300);
    const back2 = top();
    check(results, "minimised and shown again, the two rows counted meanwhile moved it on, and it is in view", Math.abs(back2 - (spot2 + 2 * rowPx)) <= 3 && inView(), `${spot2} → ${back2}`);

    // The sound: a few to choose from, the choice kept.
    const pick = document.querySelector<HTMLSelectElement>('.project-page .project-counter [data-el="sound-pick"]')!;
    const options = [...pick.options].map((o) => o.value).join(",");
    const soundBefore = localStorage.getItem("shiny.knitting.counterSoundKind");
    pick.value = "wood";
    pick.dispatchEvent(new Event("change", { bubbles: true }));
    check(results, "the counter's sounds: Shelfmind's clicker first, and others to choose, the choice kept", options === "clicker,soft,wood,tick" && localStorage.getItem("shiny.knitting.counterSoundKind") === "wood", options);
    if (soundBefore === null) localStorage.removeItem("shiny.knitting.counterSoundKind");
    else localStorage.setItem("shiny.knitting.counterSoundKind", soundBefore);
  } catch (err) {
    check(results, "the suite ran to completion", false, String((err as Error)?.message ?? err));
  } finally {
    store.highlights.set(pattern, saved);
    if (projectId) await invoke("delete_project", { id: projectId }).catch(() => {});
    tab("patterns");
  }

  const failed = results.filter((r) => !r.ok);
  return { ok: failed.length === 0, results, failed: failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ""}`) };
}

(window as unknown as Record<string, unknown>).__chartLineChecks = verifyChartLine;

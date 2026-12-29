// @ts-check
/**
 * Checks for a counter card with more counters than it has room for: they
 * stay big enough to read and scroll under the total; one is dragged to
 * another place by its name, or put at the top from its menu; the ones hidden
 * are folded away at the bottom, still counting, and come back.
 *
 * Run with the harness open:
 *   window.__manyCountersChecks()
 */

const page = /** @type {any} */ (window);

/** @param {number} ms */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param {() => unknown} pred @param {string} what */
async function waitFor(pred, what, ms = 15000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(40);
  }
}

const NAMES = ["Body", "Yoke", "Left sleeve", "Right sleeve", "Collar", "Button band", "Pocket"];

export async function verifyManyCounters() {
  /** @type {{ name: string, ok: boolean, detail: string }[]} */
  const results = [];
  /** @param {string} name @param {unknown} ok @param {unknown} [detail] */
  const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail: ok ? "" : String(detail) });
  const invoke = page.__TAURI_INTERNALS__.invoke;
  /** @param {string} sel @returns {any} */
  const $ = (sel) => document.querySelector(`.project-page .board-item.kind-counter ${sel}`);
  const card = () => /** @type {HTMLElement} */ (document.querySelector(".project-page .board-item.kind-counter"));
  /** @param {string} of */
  const names = (of) => [...document.querySelectorAll(`.project-page [data-el="${of}"] .counter-name`)].map((n) => n.textContent).join(", ");
  /** @param {string} name @returns {any} */
  const row = (name) => [...document.querySelectorAll(".project-page .counter-row")].find((r) => r.querySelector(".counter-name")?.textContent === name);
  /** Whether it can be seen in the list, all of it. @param {string} name */
  const seen = (name) => {
    const [r, b] = [row(name).getBoundingClientRect(), $(".counter-scroll").getBoundingClientRect()];
    return r.top >= b.top - 1 && r.bottom <= b.bottom + 1;
  };
  /** @param {string} name @param {string} what */
  const menu = async (name, what) => {
    row(name).querySelector('[data-act="c-menu"]').click();
    const item = [...document.querySelectorAll(".card-menu button")].find((b) => b.textContent === what);
    if (!item) throw new Error(`no ${what} in the menu of ${name}`);
    /** @type {HTMLElement} */ (item).click();
    await wait(250);
  };
  /** @param {string} name */
  const middle = (name) => {
    const b = row(name).querySelector(".counter-name").getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  };
  /** Drags a counter by its name to where another one is, or a little below it. @param {string} name @param {string} to @param {number} below */
  const drag = async (name, to, below = 0, pointerType = "mouse", drop = "pointerup") => {
    const [from, at] = [middle(name), row(to).getBoundingClientRect()];
    /** @param {string} type @param {number} x @param {number} y */
    const send = (type, x, y) => (row(name).querySelector(".counter-name")).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType, clientX: x, clientY: y, button: type === "pointermove" ? -1 : 0 }));
    send("pointerdown", from.x, from.y);
    send("pointermove", from.x, from.y + 3);
    send("pointermove", from.x, below ? at.bottom + below : at.top + 2);
    const lines = document.querySelectorAll(".project-page :is(.drop-before, .drop-after)").length;
    send(drop, from.x, below ? at.bottom + below : at.top + 2);
    await wait(250);
    return lines;
  };

  let id = "";
  try {
    id = (await invoke("add_project", { input: { name: "Many counters", patternId: null, notes: "", startedAt: null, toolIds: [], yarns: [] } })).id;
    await invoke("add_board_item", { boardId: id, input: { kind: "counter", x: 40, y: 40, w: 320, h: 440, data: {} } });
    /** @param {string} name */
    const add = (name) => invoke("add_counter", { patternId: "", projectId: id, input: { name, target: 0, enabled: true, excludedFromTotal: false, decreases: { every: 0, after: 0, times: 0 } } });
    await add(NAMES[0]);
    /** @type {any} */ (document.querySelector('.tab-bar [data-tab="projects"]')).click();
    await waitFor(() => document.querySelector(".projects"), "the projects");
    const open = async () => {
      document.querySelector(".projects, .project-page")?.dispatchEvent(new CustomEvent("open-project-page", { bubbles: true, detail: id }));
      await waitFor(() => row("Body"), "the counter card");
      await wait(300);
    };
    await open();
    const scrolls = () => $(".counter-scroll").scrollHeight > $(".counter-scroll").clientHeight + 1;
    check("one counter: all there, nothing to scroll", !card().classList.contains("counters-scroll") && !scrolls());

    // ---------- more than there is room for ----------
    for (const n of NAMES.slice(1)) await add(n);
    /** @type {any} */ (document.querySelector('.tab-bar [data-tab="projects"]')).click();
    await waitFor(() => document.querySelector(".projects"), "the projects again");
    await open();
    const zoom = () => Number($(".board-fit").style.zoom);
    check("seven counters: still big enough to read, and the list scrolls", zoom() >= 0.84 && scrolls(), `zoom ${zoom()}, ${$(".counter-scroll").scrollHeight} in ${$(".counter-scroll").clientHeight}`);
    const [inside, around] = [$(".board-fit").getBoundingClientRect(), card().getBoundingClientRect()];
    check("…in all of the card and no more", Math.abs(inside.height - around.height) < 4 && Math.abs(inside.width - around.width) < 4, `${inside.width} × ${inside.height} in ${around.width} × ${around.height}`);
    check("…and only downwards", $(".counter-scroll").scrollWidth <= $(".counter-scroll").clientWidth, `${$(".counter-scroll").scrollWidth} in ${$(".counter-scroll").clientWidth}`);
    // The first row counted brings the line saying when.
    $('[data-act="total-inc"]').click();
    await waitFor(() => $('[data-el="total"]').textContent === "1", "a row counted");
    await wait(150);
    const top = $('[data-el="total"]').getBoundingClientRect().top;
    $(".counter-scroll").scrollTop = 9999;
    await wait(100);
    check("scrolled to the end: the last one is there, the total where it was", seen("Pocket") && !seen("Body") && $('[data-el="total"]').getBoundingClientRect().top === top);
    $('[data-act="total-inc"]').click();
    await waitFor(() => $('[data-el="total"]').textContent === "2", "another row counted");
    await wait(150);
    check("…and a row counted leaves it scrolled where it was", seen("Pocket") && /2/.test(row("Pocket").querySelector(".counter-count").textContent));
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 40 });
    row("Pocket").dispatchEvent(wheel);
    check("the wheel is the list's there, not the board's", !wheel.defaultPrevented);

    // ---------- moved about ----------
    await menu("Pocket", "Move to top");
    check("Move to top puts it first, in sight", names("counterlist") === "Pocket, Body, Yoke, Left sleeve, Right sleeve, Collar, Button band" && seen("Pocket"), names("counterlist"));
    row("Pocket").querySelector('[data-act="c-menu"]').click();
    check("…and the first one's menu does not have it", ![...document.querySelectorAll(".card-menu button")].some((b) => b.textContent === "Move to top"));
    row("Pocket").querySelector('[data-act="c-menu"]').click();
    const at = card().getBoundingClientRect();
    const lines = await drag("Yoke", "Pocket");
    check("dragged by its name, a line shows where, and it goes there", lines === 1 && names("counterlist").startsWith("Yoke, Pocket, Body"), `${lines} ${names("counterlist")}`);
    check("…the card staying where it is, and no line left", card().getBoundingClientRect().left === at.left && card().getBoundingClientRect().top === at.top && !document.querySelector(":is(.moving, .drop-before, .drop-after)"));
    $(".counter-scroll").scrollTop = 9999;
    await wait(60);
    await drag("Collar", "Button band", 4);
    check("dragged past the last one, it goes last", names("counterlist").endsWith("Button band, Collar"), names("counterlist"));
    const order = names("counterlist");
    await drag("Collar", "Button band", 0, "touch");
    check("a finger scrolls, and drags none", names("counterlist") === order, names("counterlist"));
    await drag("Collar", "Button band", 0, "mouse", "pointercancel");
    check("a drag broken off moves none", names("counterlist") === order && !document.querySelector(":is(.moving, .drop-before)"), names("counterlist"));

    // ---------- hidden ----------
    check("none hidden: no tray", $(".counter-tray").hidden);
    for (const n of ["Collar", "Button band", "Right sleeve", "Left sleeve", "Yoke"]) await menu(n, "Hide");
    check("hidden, they are folded away at the bottom", names("counterlist") === "Pocket, Body" && names("traylist") === "Yoke, Left sleeve, Right sleeve, Button band, Collar" && !$(".counter-tray").open && $("summary").textContent === "5 hidden", `${names("counterlist")} | ${names("traylist")} | ${$("summary").textContent}`);
    check("…and what is left fits, with nothing to scroll", !card().classList.contains("counters-scroll") && seen("Body"));
    $('[data-act="total-inc"]').click();
    await waitFor(() => $('[data-el="total"]').textContent === "3", "a row counted with some hidden");
    check("a hidden one goes on counting", /3/.test(row("Collar").querySelector(".counter-count").textContent), row("Collar").querySelector(".counter-count").textContent);
    $("summary").click();
    await wait(250);
    check("the tray opens, to look or count there", $(".counter-tray").open && card().classList.contains("counters-scroll"));
    row("Collar").querySelector('[data-act="c-inc"]').click();
    await waitFor(() => /4/.test(row("Collar").querySelector(".counter-count").textContent), "one counted in the tray");
    check("…and stays open as it is counted in", $(".counter-tray").open);
    await menu("Collar", "Show");
    check("Show puts one back where it was, in sight", names("counterlist") === "Pocket, Body, Collar" && seen("Collar"), names("counterlist"));
    $("summary").click();
    await wait(200);
    const yoke = page.__store.counters.find((/** @type {any} */ c) => c.projectId === id && c.name === "Yoke");
    await invoke("update_counter", { id: yoke.id, name: "Yoke", target: 0, excludedFromTotal: false, decreases: { every: 4, after: 4, times: 3 } });
    $('[data-act="total-inc"]').click();
    await waitFor(() => $("summary").classList.contains("due"), "the tray told of the decrease");
    check("a decrease on a hidden one is said on the closed tray", $("summary").textContent === "4 hidden · Yoke: decrease", $("summary").textContent);
    /** @type {any} */ (document.querySelector('.tab-bar [data-tab="projects"]')).click();
    await waitFor(() => document.querySelector(".projects"), "the projects once more");
    await open();
    check("opened again, each is where it was put", names("counterlist") === "Pocket, Body, Collar" && names("traylist") === "Yoke, Left sleeve, Right sleeve, Button band", `${names("counterlist")} | ${names("traylist")}`);

    // ---------- small, and with its settings ----------
    card().style.width = "180px";
    card().style.height = "230px";
    await wait(300);
    const least = $(".counter-scroll").getBoundingClientRect();
    check("a small card has the total and a counter at least, and the rest to scroll to", scrolls() && row("Pocket").getBoundingClientRect().bottom <= least.bottom + 1 && $(".counter-total").getBoundingClientRect().bottom <= least.top + 1, `${row("Pocket").getBoundingClientRect().bottom} in ${least.bottom}`);
    card().style.width = "320px";
    card().style.height = "300px";
    $('[data-act="settings"]').click();
    await wait(300);
    check("its settings open, the whole card scrolls", card().classList.contains("fit-scrolls") && !card().classList.contains("counters-scroll") && card().scrollHeight > card().clientHeight);
    $('[data-act="settings"]').click();
    await wait(200);
    check("…and closed, the list again", !card().classList.contains("fit-scrolls") && card().classList.contains("counters-scroll"));
  } catch (err) {
    check("the suite ran to completion", false, err instanceof Error ? err.message : err);
  } finally {
    /** @type {any} */ (document.querySelector('.tab-bar [data-tab="patterns"]')).click();
    if (id) await invoke("delete_project", { id }).catch(() => {});
  }
  const failed = results.filter((r) => !r.ok);
  return { ok: !failed.length, results, failed: failed.map((r) => `${r.name}: ${r.detail}`) };
}

page.__manyCountersChecks = verifyManyCounters;

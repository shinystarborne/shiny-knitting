import { api, type Counter, type CountKeys, type CountOutcome, type Progress } from "../api";
import { announce, isAbout, newSender, onCountNews } from "../counter-sync";
import { rememberedBounds } from "../pip";
import { rowsCounted } from "../auto-timer";
import { askYesNo, say } from "../dialogs";
import { closestEl } from "../dom";
import { openMenu } from "../menu";
import { CLICK_SOUNDS, clickSound, DECREASE_SOUNDS, decreaseSound, isClickMuted, playClick, playDecreaseSound, setClickMuted, setClickSound, setDecreaseSound, type ClickSound, type DecreaseSound } from "./click";
import { askCounter } from "./counter-form";
import { decreaseRow, decreaseState, decreaseText, reachedDecrease } from "./decreases";
import { captureKey, isPlainPress, keyLabel } from "./keys";
import { lastCounted, noteCounted, sinceLabel } from "./last-count";

/**
 * The row counter.
 *
 * One project total, which always counts, plus any number of named counters
 * that can be switched on individually.
 *
 * The distinction matters and is the whole design here. The total is the single
 * running figure for the project and moves on every counting action, always.
 * A counter is a named place that also moves when it is enabled -- a front, a
 * sleeve, a collar, a lace repeat. Several can be enabled at once, so working
 * two sleeves alternately advances both from the same rows. Counters never
 * affect each other; each has its own count and its own target, and its own
 * decreases: the counter lights up, and a sound is heard, when the row about
 * to be knitted is one of them.
 *
 * With many of them the list scrolls under the total, which stays. The ones
 * needed are kept in sight by dragging them up by their names, or by hiding
 * the others: those are folded away at the bottom, and count as they did.
 *
 * Large + and - buttons are deliberate: they get clicked one-handed, without
 * aiming, while the eyes stay on the needles. The keyboard mirrors them, Shift
 * for larger steps, and a click sound confirms the press registered.
 */
export class RowCounter {
  private root: HTMLElement;
  private patternId: string;
  /** The project it counts for; null for the pattern's own counter. */
  private projectId: string | null;

  private counters: Counter[] = [];
  private progress: Progress | null = null;
  /** The count up / count down keys, shared by every pattern. */
  private keys: CountKeys = { up: "KeyJ", down: "KeyK" };
  /** This counter, as the sender of its news to the picture-in-picture one. */
  private me = newSender();

  // Element references, kept to avoid re-querying on every render.
  private totalValue!: HTMLElement;
  private counterList!: HTMLElement;
  /** The hidden counters, folded away under the others. */
  private tray!: HTMLDetailsElement;
  private soundButton!: HTMLButtonElement;
  private sinceLine!: HTMLElement;
  /** Ticks the "Last counted" line each second, while the counter is on the page. */
  private sinceTimer: number | null = null;
  /**
   * Told of every row counted on the total -- by its buttons, the arrow and
   * +/- keys, or the row keys -- so the reader beside it steps its line by as
   * many rows. A counter's own buttons are a nudge, and do not tell it.
   */
  onRowsCounted: ((delta: number) => void) | null = null;

  constructor(root: HTMLElement, patternId: string, projectId: string | null = null) {
    this.root = root;
    this.patternId = patternId;
    this.projectId = projectId;
    this.build();
    // Counted in picture in picture: shown here, and the line beside steps with it.
    const stop = onCountNews(this.me, (news) => {
      if (!this.root.isConnected) return stop();
      if (!isAbout(news, this.patternId, this.projectId)) return;
      void this.refresh()
        .then(() => {
          if (news.from === "pip" && news.rows) this.onRowsCounted?.(news.rows);
        })
        .catch(() => {});
    });
  }

  /** Tells the picture-in-picture counter of a change here. */
  private tell(rows = 0): void {
    announce({ patternId: this.patternId, projectId: this.projectId ?? "", rows, from: "page", sender: this.me });
  }

  private build(): void {
    // Add to the host's classes rather than replacing them, so the container's
    // own class (e.g. "counter-slot") stays intact.
    this.root.classList.add("counter");
    this.root.innerHTML = `
      <div class="counter-head">
        <h3>Row counter</h3>
        <button class="ghost counter-pip-open" data-act="pip" title="Picture in picture: the counter in a small window on top of other programs, its keys counting while they are in front" aria-label="Picture in picture">⧉</button>
        <button class="ghost counter-sound counter-setting" data-act="sound" title="Counting sound">♪</button>
        <button class="ghost counter-gear" data-act="settings" title="Settings: sound, keys, ±10, Reset, and counters" aria-label="Counter settings" aria-pressed="false">⚙</button>
      </div>
      <div class="counter-body">
        <div class="counter-total">
          <label>Project total</label>
          <div class="stepper big">
            <button data-act="total-dec" title="Subtract 1">−</button>
            <span class="value" data-el="total">0</span>
            <button data-act="total-inc" title="Add 1">+</button>
          </div>
          <p class="counter-since" data-el="since" hidden></p>
          <div class="quick counter-setting">
            <button data-act="total-dec10" title="Subtract 10">−10</button>
            <button data-act="total-inc10" title="Add 10">+10</button>
            <button data-act="total-reset" title="Reset to zero">Reset</button>
          </div>
          <p class="hint counter-setting">
            Counts every row, along with every counter that is on.
          </p>
        </div>

        <div class="counter-counters">
          <div class="counter-counters-head">
            <label>Counters</label>
            <button class="ghost" data-act="add-counter" title="Add a counter for a part counted separately">+ Add</button>
          </div>
          <div class="counter-scroll">
            <div class="counter-all">
              <ul data-el="counterlist" class="counter-list"></ul>
              <details class="counter-tray" data-el="tray" hidden>
                <summary data-el="tray-says"></summary>
                <ul data-el="traylist" class="counter-list"></ul>
              </details>
            </div>
          </div>
          <p class="hint counter-setting">
            The dot turns a counter on or off. An off counter keeps its count but
            stops counting. Several can be on at once.
          </p>
        </div>

        <div class="counter-keys counter-setting">
          <label>Keys</label>
          <div class="key-row">
            <span>Count up</span>
            <button class="key-chip" data-act="key-up" title="Choose the key that counts a row"></button>
          </div>
          <div class="key-row">
            <span>Count down</span>
            <button class="key-chip" data-act="key-down" title="Choose the key that counts a row back"></button>
          </div>
          <div class="key-row">
            <span>Sound</span>
            <select class="counter-sound-pick" data-el="sound-pick" title="Sound for each count (plays when chosen)">
              ${CLICK_SOUNDS.map((s) => `<option value="${s.key}" ${s.key === clickSound() ? "selected" : ""}>${s.label}</option>`).join("")}
            </select>
          </div>
          <div class="key-row">
            <span>Decrease sound</span>
            <select class="counter-sound-pick" data-el="decrease-pick" title="Sound when the next row is a decrease row (plays when chosen)">
              ${DECREASE_SOUNDS.map((s) => `<option value="${s.key}" ${s.key === decreaseSound() ? "selected" : ""}>${s.label}</option>`).join("")}
              <option value="off" ${decreaseSound() === "off" ? "selected" : ""}>Off</option>
            </select>
          </div>
          <p class="hint">
            These keys count the total and every counter that is on, and move the
            highlight line. Shift counts without moving the line; Alt moves it
            without counting. A counter can have its own key (<em>Key</em> in its
            ⋯ menu): the key works like its + button, and Shift with it like −.
          </p>
          <p class="hint">
            In picture in picture (⧉) the same keys count from any program, and reach no
            other while the small window listens. ⏸ there gives them back.
          </p>
        </div>
      </div>
    `;

    this.totalValue = this.q('[data-el="total"]');
    this.counterList = this.q('[data-el="counterlist"]');
    this.tray = this.q('[data-el="tray"]');
    this.soundButton = this.q('[data-act="sound"]');
    this.sinceLine = this.q('[data-el="since"]');
    this.paintSoundButton();
    this.bindDecreaseSound();

    this.root.addEventListener("click", (e) => this.onClick(e));
    this.counterList.addEventListener("pointerdown", (e) => this.onGrab(e));
    // A sound picked is heard at once, and switched on if it was off.
    this.q<HTMLSelectElement>('[data-el="sound-pick"]').addEventListener("change", (e) => {
      setClickSound((e.target as HTMLSelectElement).value as ClickSound);
      if (isClickMuted()) {
        setClickMuted(false);
        this.paintSoundButton();
      }
      playClick();
    });
  }

  /** Picked, a decrease sound is heard, as it will be. */
  private bindDecreaseSound(): void {
    this.q<HTMLSelectElement>('[data-el="decrease-pick"]').addEventListener("change", (e) => {
      setDecreaseSound((e.target as HTMLSelectElement).value as DecreaseSound | "off");
      playDecreaseSound();
    });
  }

  private q<T extends HTMLElement>(sel: string): T {
    return this.root.querySelector(sel) as T;
  }

  private paintSoundButton(): void {
    const muted = isClickMuted();
    this.soundButton.textContent = muted ? "♪̸" : "♪";
    this.soundButton.classList.toggle("off", muted);
    this.soundButton.title = muted
      ? "Counting sound is off. Click to turn it on."
      : "Counting sound is on. Click to turn it off.";
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const btn = closestEl(e.target, "button[data-act]");
    if (!btn) return;
    try {
      await this.dispatch(btn, btn.dataset.act, btn.dataset.id, e.shiftKey);
    } catch (err) {
      // A rejected command must not surface as an unhandled rejection; the
      // panel simply keeps showing the state it already has.
      console.error("Counter action failed:", err);
    }
  }

  private async dispatch(
    btn: HTMLElement,
    act: string | undefined,
    id: string | undefined,
    shift: boolean,
  ): Promise<void> {
    const step = shift ? 10 : 1;

    switch (act) {
      case "total-inc":
        await this.count(step);
        break;
      case "total-dec":
        await this.count(-step);
        break;
      case "total-inc10":
        await this.count(10);
        break;
      case "total-dec10":
        await this.count(-10);
        break;
      case "total-reset":
        await api.setTotalRows(this.patternId, this.projectId, 0);
        await this.refresh();
        this.tell();
        break;

      // A counter's own buttons. These move that counter alone, which is how
      // one is nudged or checked against the pattern without counting a
      // project row.
      case "c-inc":
        if (id) await this.countOne(id, step);
        break;
      case "c-dec":
        if (id) await this.countOne(id, -step);
        break;
      case "c-toggle":
        if (id) await this.toggle(id);
        break;
      case "c-reset":
        if (id) {
          await api.resetCounter(id);
          await this.refresh();
          this.tell();
        }
        break;
      case "c-menu":
        if (id) this.openCounterMenu(btn, id);
        break;
      case "c-edit":
        if (id) await this.editCounter(id);
        break;
      case "c-decreases":
        if (id) await this.editCounter(id, "decreases");
        break;
      case "c-copy":
        if (id) {
          const copy = await api.duplicateCounter(id);
          await this.refresh();
          this.tell();
          this.show(copy.id);
        }
        break;
      case "c-top":
        if (id) await this.move(id, this.counters.find((c) => !c.hidden)?.id ?? null);
        break;
      case "c-hide":
      case "c-show":
        if (id) {
          await api.setCounterHidden(id, act === "c-hide");
          await this.refresh();
          this.tell();
          if (act === "c-show") this.show(id);
        }
        break;
      case "c-del":
        if (id) await this.removeCounter(id);
        break;
      case "add-counter":
        await this.promptCounter();
        break;
      case "key-up":
        await this.chooseCountKey("up");
        break;
      case "key-down":
        await this.chooseCountKey("down");
        break;
      case "c-key":
        if (id) await this.chooseCounterKey(id);
        break;
      case "pip":
        try {
          await api.openCounterPip(this.patternId, this.projectId, rememberedBounds());
        } catch (e) {
          await say(e instanceof Error ? e.message : String(e), "Picture in picture");
        }
        break;

      case "sound":
        setClickMuted(!isClickMuted());
        this.paintSoundButton();
        // Give the turned-on state something to prove itself with.
        if (!isClickMuted()) playClick();
        break;

      case "settings": {
        // Only the counts, until the gear: the rest is set up once and left.
        const open = this.root.classList.toggle("settings-open");
        btn.setAttribute("aria-pressed", String(open));
        btn.classList.toggle("on", open);
        break;
      }
    }
  }

  /**
   * One counting action: the project total, plus every enabled counter.
   *
   * The click is played here rather than on the keypress so that it follows
   * the count actually landing, and only when one did.
   */
  private async count(delta: number, moveLine = true): Promise<void> {
    const outcome = await api.countRows(this.patternId, this.projectId, delta);
    playClick(delta < 0);
    const decrease = reachedDecrease(this.counters, outcome.counters);
    if (decrease) playDecreaseSound();
    noteCounted(this.patternId, this.projectId);
    this.apply(outcome);
    // The one to decrease on may be further down the list.
    if (decrease) this.show(this.counterList.querySelector<HTMLElement>(".counter-row.due")?.dataset.id);
    this.tell(delta);
    // The timer hears it: a project's card may keep the timer by the counter.
    if (this.projectId) rowsCounted(this.projectId, delta);
    if (moveLine) this.onRowsCounted?.(delta);
  }

  private async countOne(id: string, delta: number): Promise<void> {
    const outcome = await api.countCounter(id, delta);
    playClick(delta < 0);
    if (reachedDecrease(this.counters, outcome.counters)) playDecreaseSound();
    noteCounted(this.patternId, this.projectId);
    this.apply(outcome);
    this.tell();
    if (this.projectId) rowsCounted(this.projectId, delta);
  }

  private async toggle(id: string): Promise<void> {
    const current = this.counters.find((c) => c.id === id);
    if (!current) return;
    const outcome = await api.setCounterEnabled(this.patternId, this.projectId, id, !current.enabled);
    this.apply(outcome);
    this.tell();
  }

  /**
   * The one counting action the keyboard drives.
   *
   * Public because the highlight line's row keys call it: stepping the line
   * along a schematic and counting the row are the same action, and going
   * through here keeps the on-screen numbers, the database and the saved
   * progress from ever disagreeing.
   */
  async countRows(delta: number, moveLine = true): Promise<void> {
    try {
      await this.count(delta, moveLine);
    } catch (err) {
      // Called fire-and-forget from the row keys, so a rejection here would
      // otherwise be an unhandled promise rejection.
      console.error("Counting failed:", err);
    }
  }

  private apply(outcome: CountOutcome): void {
    this.counters = outcome.counters;
    if (this.progress) this.progress.totalRows = outcome.totalRows;
    this.render();
  }

  private async promptCounter(): Promise<void> {
    const setup = await askCounter(null);
    if (!setup) return;
    // New counters start switched on: someone who has just named the part
    // they are working is almost certainly working it.
    const created = await api.addCounter(this.patternId, this.projectId, { ...setup, enabled: true });
    await this.refresh();
    this.tell();
    this.show(created.id);
  }

  /**
   * Scrolls the list to a counter: a new one, or one with a decrease. Only the
   * list, or the card with its settings open, and never the board around it.
   * After two frames, as the card is fitted again to what is new in it first.
   */
  private show(id: string | undefined): void {
    if (!id) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const row = this.root.querySelector<HTMLElement>(`.counter-row[data-id="${id}"]`);
      for (const box of [row?.closest<HTMLElement>(".counter-scroll"), row?.closest<HTMLElement>(".board-item")]) {
        if (!row || !box || box.scrollHeight <= box.clientHeight) continue;
        const [r, b] = [row.getBoundingClientRect(), box.getBoundingClientRect()];
        // The card and the board around it are zoomed: what is seen, in the box's own pixels.
        const scale = b.height / box.offsetHeight || 1;
        if (r.top < b.top) box.scrollTop -= (b.top - r.top) / scale;
        else if (r.bottom > b.bottom) box.scrollTop += (r.bottom - b.bottom) / scale;
      }
    }));
  }

  /** Puts a counter before another one, or last. */
  private async move(id: string, before: string | null): Promise<void> {
    if (id === before) return;
    await api.moveCounter(id, before);
    await this.refresh();
    this.tell();
    this.show(id);
  }

  /**
   * A counter dragged by its name to another place, a line showing where.
   * A finger scrolls the list instead: its ⋯ has Move to top.
   */
  private onGrab(e: PointerEvent): void {
    const id = closestEl(e.target, ".counter-name")?.closest<HTMLElement>(".counter-row")?.dataset.id;
    if (!id || e.button || e.pointerType === "touch") return;
    const list = this.counterList;
    const box = list.closest<HTMLElement>(".counter-scroll")!;
    const rows = () => [...list.querySelectorAll<HTMLElement>(".counter-row")];
    const from = e.clientY;
    /** The counter it would go before, null for last; undefined until it moves. */
    let before: string | null | undefined;
    let timer = 0;
    let y = from;
    // Painted from what is there now: a row counted meanwhile makes the list anew.
    const paint = () => {
      const all = rows();
      const next = all.find((r) => {
        const b = r.getBoundingClientRect();
        return y < b.top + b.height / 2;
      });
      before = next?.dataset.id ?? null;
      for (const r of all) {
        r.classList.toggle("moving", r.dataset.id === id);
        r.classList.toggle("drop-before", r === next);
        r.classList.toggle("drop-after", !next && r === all[all.length - 1]);
      }
      // Held at an edge, the list goes on scrolling.
      const b = box.getBoundingClientRect();
      if (y < b.top + 16) box.scrollTop -= 8;
      else if (y > b.bottom - 16) box.scrollTop += 8;
    };
    const move = (m: PointerEvent) => {
      y = m.clientY;
      if (before === undefined && Math.abs(y - from) < 5) return;
      if (!timer) timer = window.setInterval(paint, 40);
      paint();
    };
    const end = (m: Event) => {
      if (m instanceof KeyboardEvent && m.key !== "Escape") return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", end, true);
      window.clearInterval(timer);
      for (const r of rows()) r.classList.remove("moving", "drop-before", "drop-after");
      if (m.type !== "pointerup" || before === undefined) return;
      // Before itself, or before the one after it: where it is already.
      const all = rows().map((r) => r.dataset.id);
      if (before === id || (all[all.indexOf(id) + 1] ?? null) === before) return;
      void this.move(id, before).catch((err) => console.error("Moving a counter failed:", err));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", end, true);
  }

  private async editCounter(id: string, at: "name" | "decreases" = "name"): Promise<void> {
    const current = this.counters.find((c) => c.id === id);
    if (!current) return;
    const setup = await askCounter(current, at);
    if (!setup) return;
    await api.updateCounter(id, setup.name, setup.target, setup.excludedFromTotal, setup.decreases);
    await this.refresh();
    this.tell();
  }

  private async removeCounter(id: string): Promise<void> {
    const counter = this.counters.find((c) => c.id === id);
    if (!counter) return;
    // Nothing counted on it is nothing to lose.
    if (counter.current && !(await askYesNo(`Remove “${counter.name}”? Its count, ${counter.current}, goes with it.`, { title: "Remove counter", okLabel: "Remove", danger: true }))) return;
    await api.deleteCounter(id);
    await this.refresh();
    this.tell();
  }

  /** A counter's ⋯: everything about it but counting. */
  private openCounterMenu(button: HTMLElement, id: string): void {
    const c = this.counters.find((x) => x.id === id);
    if (!c) return;
    openMenu(
      button,
      [
        { key: "c-edit", label: "Edit…" },
        { key: "c-decreases", label: "Decreases…" },
        { key: "c-copy", label: "Duplicate" },
        { key: "c-key", label: c.hotkey ? `Key: ${keyLabel(c.hotkey)}…` : "Key…" },
        "-",
        ...(c.hidden || this.counters.find((x) => !x.hidden) === c ? [] : [{ key: "c-top", label: "Move to top" }]),
        c.hidden ? { key: "c-show", label: "Show" } : { key: "c-hide", label: "Hide" },
        "-",
        { key: "c-reset", label: "Reset to 0" },
        { key: "c-del", label: "Remove", danger: true },
      ],
      (act) => void this.dispatch(button, act, id, false).catch((err) => console.error("Counter action failed:", err)),
    );
  }

  /** Loads counters, progress and keys, then paints. */
  async refresh(): Promise<void> {
    const [counters, progress, keys] = await Promise.all([
      api.listCounters(this.patternId, this.projectId),
      api.getProgress(this.patternId, this.projectId),
      api.getCountKeys(),
    ]);
    this.counters = counters;
    this.progress = progress;
    this.keys = keys;
    this.render();
  }

  /** The count up / count down keys, for the reader's row keys. */
  get countKeys(): CountKeys {
    return this.keys;
  }

  /**
   * What a key is already used for, if anything, so one key never does two
   * things. `except` is the thing being given the key, which may keep it.
   */
  private keyOwner(code: string, except: string): string | null {
    if (except !== "up" && this.keys.up === code) return "Count up";
    if (except !== "down" && this.keys.down === code) return "Count down";
    const counter = this.counters.find((c) => c.hotkey === code && c.id !== except);
    return counter ? `the “${counter.name}” counter` : null;
  }

  private async chooseCountKey(which: "up" | "down"): Promise<void> {
    const title = which === "up" ? "Count up key" : "Count down key";
    const code = await captureKey(title, this.keys[which]);
    if (code === null || code === this.keys[which]) return;
    if (code === "") {
      // Counting must always have both keys; Clear here puts back the default.
      await this.saveCountKey(which, which === "up" ? "KeyJ" : "KeyK");
      return;
    }
    const owner = this.keyOwner(code, which);
    if (owner) {
      await say(`${keyLabel(code)} is already the key for ${owner}.`, title);
      return;
    }
    await this.saveCountKey(which, code);
  }

  private async saveCountKey(which: "up" | "down", code: string): Promise<void> {
    const next = { ...this.keys, [which]: code };
    try {
      this.keys = await api.saveCountKeys(next);
    } catch (e) {
      await say(e instanceof Error ? e.message : String(e), "Keys");
    }
    this.render();
    // The picture-in-picture counter takes the new key.
    this.tell();
  }

  private async chooseCounterKey(id: string): Promise<void> {
    const counter = this.counters.find((c) => c.id === id);
    if (!counter) return;
    const code = await captureKey(`Key for “${counter.name}”`, counter.hotkey);
    if (code === null || code === counter.hotkey) return;
    if (code) {
      const owner = this.keyOwner(code, id);
      if (owner) {
        await say(`${keyLabel(code)} is already the key for ${owner}.`, "Counter key");
        return;
      }
    }
    await api.setCounterKey(id, code);
    counter.hotkey = code;
    this.render();
    this.tell();
  }

  /** The rows counted on the total. */
  get totalRows(): number {
    return this.progress?.totalRows ?? 0;
  }

  /**
   * The "Last counted 30 seconds ago" line, going up from the last count, so a
   * press that may not have landed can be checked at a glance. Hidden until
   * something has been counted.
   */
  private paintSince(): void {
    const at = lastCounted(this.patternId, this.projectId);
    this.sinceLine.hidden = at === null;
    if (at === null) return;
    this.sinceLine.textContent = `Last counted ${sinceLabel(Date.now() - at)}`;
    this.sinceLine.title = `Last counted at ${new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })}`;
    if (this.sinceTimer === null) {
      this.sinceTimer = window.setInterval(() => {
        // The counter has no teardown: it stops when its page is gone.
        if (!this.root.isConnected) {
          window.clearInterval(this.sinceTimer!);
          this.sinceTimer = null;
          return;
        }
        this.paintSince();
      }, 1000);
    }
  }

  private render(): void {
    if (!this.progress) return;
    this.totalValue.textContent = String(this.progress.totalRows);
    this.paintSince();
    // For what follows the count on the page around it: a chart's marked row.
    this.root.dispatchEvent(new CustomEvent("counter-total", { bubbles: true, detail: this.progress.totalRows }));
    this.q('[data-act="key-up"]').textContent = keyLabel(this.keys.up);
    this.q('[data-act="key-down"]').textContent = keyLabel(this.keys.down);

    const hidden = this.counters.filter((c) => c.hidden);
    this.counterList.innerHTML = this.counters.length
      ? this.counters.filter((c) => !c.hidden).map(rowHtml).join("")
      : '<li class="counter-empty">No counters yet. + Add makes one for each part counted separately.</li>';

    this.tray.hidden = !hidden.length;
    this.q('[data-el="traylist"]').innerHTML = hidden.map(rowHtml).join("");
    // Hidden, a decrease is still said.
    const due = hidden.filter((c) => c.enabled && decreaseState(c)?.due).map((c) => c.name);
    const says = this.q('[data-el="tray-says"]');
    says.textContent = `${hidden.length} hidden${due.length ? ` · ${due.join(", ")}: decrease` : ""}`;
    says.classList.toggle("due", !!due.length);
  }

  /**
   * The count keys away from the reader -- on a project's page, say: the count
   * up and count down keys count a row, and a counter's own key counts it.
   * Nothing else, so the arrow and +/- keys keep their usual jobs there.
   */
  handleCountKey(e: KeyboardEvent): boolean {
    if (!isPlainPress(e) || !e.code) return false;
    const own = this.counters.find((c) => c.hotkey === e.code);
    if (own) {
      void this.countOne(own.id, e.shiftKey ? -1 : 1).catch((err) => console.error("Counting failed:", err));
      return true;
    }
    if (e.code !== this.keys.up && e.code !== this.keys.down) return false;
    void this.countRows(e.code === this.keys.up ? 1 : -1).catch((err) => console.error("Counting failed:", err));
    return true;
  }

  /**
   * Applies the number keys while the reader has focus.
   *
   * The handled/not-handled decision is synchronous: the caller must be able
   * to preventDefault in the same event dispatch, before the counting round
   * trip, or an arrow key would scroll the page as well as count. PageDown and
   * PageUp are deliberately absent -- the reader intercepts them first to
   * scroll the pattern under a stationary line.
   *
   * The arrow and +/- keys go through the one action, so the total and the
   * enabled counters move together. A counter given its own key is the
   * exception, by request: that key counts that counter alone, the same as its
   * own + button, and Shift with it counts it down.
   */
  handleKey(e: KeyboardEvent): boolean {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      return false;
    }
    // Ctrl, Alt or Cmd with a key is a shortcut of its own (Ctrl+= zooms),
    // never a row. Shift is the ×10.
    if (!isPlainPress(e)) return false;
    if (e.code) {
      const own = this.counters.find((c) => c.hotkey === e.code);
      if (own) {
        void this.countOne(own.id, e.shiftKey ? -1 : 1).catch((err) => console.error("Counting failed:", err));
        return true;
      }
    }
    const step = e.shiftKey ? 10 : 1;
    let delta: number | null = null;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowRight":
        delta = step;
        break;
      case "ArrowUp":
      case "ArrowLeft":
        delta = -step;
        break;
      case "+":
      case "=":
        delta = step;
        break;
      case "-":
        delta = -step;
        break;
    }
    if (delta === null) return false;
    void this.count(delta).catch((err) => console.error("Counting failed:", err));
    return true;
  }
}

/**
 * One counter: the project total's stepper, smaller, its name over its count
 * between − and +, and under them how far it is, marked with its decreases.
 * As tall with a decrease next as without one, so lighting up moves nothing.
 */
function rowHtml(c: Counter): string {
  const id = escapeHtml(c.id);
  const name = escapeHtml(c.name);
  const complete = c.target > 0 && c.current >= c.target;
  const s = decreaseState(c);
  const due = !!s?.due && c.enabled;
  // A short badge, because a long one eats the name. The explanation lives in
  // the tooltip rather than in the word.
  const own = c.excludedFromTotal ? `<span class="badge" title="This counter’s own buttons don’t change the project total">own</span>` : "";
  const key = c.hotkey
    ? `<span class="key-chip" title="${escapeHtml(keyLabel(c.hotkey))} counts this counter; with Shift it counts down">${escapeHtml(keyLabel(c.hotkey))}</span>`
    : "";
  return `
    <li class="counter-row${c.enabled ? " on" : ""}${due ? " due" : ""}" data-id="${id}">
      <button class="counter-step" data-act="c-dec" data-id="${id}" title="Subtract 1" aria-label="Subtract 1 from ${name}">−</button>
      <div class="counter-info">
        <div class="counter-top">
          <button class="counter-toggle" data-act="c-toggle" data-id="${id}"
            title="${c.enabled ? "On: click to turn off" : "Off: click to turn on"}"
            aria-label="${name}: ${c.enabled ? "on" : "off"}" aria-pressed="${c.enabled}">${c.enabled ? "●" : "○"}</button>
          <span class="counter-name" title="${name}${c.hidden ? "" : ": drag to move"}">${name}</span>${own}${key}
          <button class="counter-menu" data-act="c-menu" data-id="${id}" title="Edit, move, hide, reset, remove" aria-label="${name}: more" aria-haspopup="menu" aria-expanded="false">⋯</button>
        </div>
        <span class="counter-count${complete ? " complete" : ""}"><b>${c.current}</b>${c.target > 0 ? ` / ${c.target}` : ""}</span>
      </div>
      <button class="counter-step" data-act="c-inc" data-id="${id}" title="Add 1" aria-label="Add 1 to ${name}">+</button>
      ${trackHtml(c)}
      ${s ? `<p class="counter-decrease" data-el="decrease">${escapeHtml(decreaseText(s))}</p>` : ""}
    </li>`;
}

/** Marks closer together than this many on one counter would be one grey bar. */
const MAX_MARKS = 60;

/** How far a counter is on the way to its last row (or last decrease), a mark at each decrease; nothing without an end. */
function trackHtml(c: Counter): string {
  const s = decreaseState(c);
  const count = s?.total ?? 0;
  const end = c.target || (count ? decreaseRow(c.decreases, count - 1) : 0);
  if (!end) return "";
  const at = (row: number) => `${Math.min(100, (row / end) * 100).toFixed(2)}%`;
  const marks = count > MAX_MARKS ? "" : Array.from({ length: count }, (_, n) => {
    const row = decreaseRow(c.decreases, n);
    return `<i class="${n < s!.done ? "done" : row === s!.next ? "next" : ""}" style="left:${at(row)}" title="Row ${row}"></i>`;
  }).join("");
  return `<div class="counter-track" aria-hidden="true"><span style="width:${at(c.current)}"></span>${marks}</div>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

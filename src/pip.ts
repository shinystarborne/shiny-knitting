import { api, type Counter, type CountOutcome, type PipBounds, type PipKey, type PipStatus } from "./api";
import { announce, isAbout, newSender, onCountNews } from "./counter-sync";
import { playClick, playDecreaseSound } from "./reader/click";
import { decreaseState, isDue, reachedDecrease } from "./reader/decreases";
import { keyLabel } from "./reader/keys";
import { lastCounted, noteCounted, sinceLabel } from "./reader/last-count";

/** Where the window was last, so it opens there again. */
export const PIP_BOUNDS_KEY = "counter-pip:bounds";

/** The bounds remembered, if any make sense. */
export function rememberedBounds(): PipBounds | null {
  try {
    const b = JSON.parse(localStorage.getItem(PIP_BOUNDS_KEY) ?? "null") as PipBounds | null;
    return b && [b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n)) ? b : null;
  } catch {
    return null;
  }
}

/** Names in a list: "J", "J and K", "J, K and S". */
function listed(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A key as the line says it: Shift with it spelled out. */
function keyName(k: PipKey): string {
  return `${k.shift ? "Shift+" : ""}${keyLabel(k.code)}`;
}

/**
 * The row counter in picture in picture: a small window on top of the
 * others, its project's name, the total with − and +, when it last counted,
 * the counters that are on, and the keys it counts with while another
 * program is in front. All of it lights up when the next row is a decrease
 * row, to be seen from the corner of an eye.
 *
 * The keys are the counter's own, chosen under its ⚙: count up, count down,
 * and a counter's own key (Shift with it counts that counter down). The
 * backend holds them and calls `window.__pipKey(id)` when one is pressed; the
 * buttons count the same way. Every count is told to the project's page
 * (counter-sync), which moves its line and its timer.
 */
export class PipCounter {
  private root: HTMLElement;
  private patternId: string;
  private projectId: string | null;
  private me = newSender();
  private total = 0;
  private counters: Counter[] = [];
  private status: PipStatus | null = null;
  /** One count at a time, in the order pressed: a quick double press is two rows. */
  private queue: Promise<void> = Promise.resolve();
  /** The keys as last seen (count keys and counters' own), to take new ones when they change. */
  private keySign: string | null = null;
  /** Ticks the "Last counted" line each second. */
  private sinceTimer: number | null = null;

  constructor(root: HTMLElement, patternId: string, projectId: string | null) {
    this.root = root;
    this.patternId = patternId;
    this.projectId = projectId;
  }

  async mount(): Promise<void> {
    this.root.classList.add("pip");
    this.root.innerHTML = `
      <header class="pip-head" data-tauri-drag-region>
        <span class="pip-name" data-el="name" data-tauri-drag-region>Row counter</span>
        <button class="pip-btn" data-act="listen" title="Pause the keys, so they reach other programs again"></button>
        <button class="pip-btn" data-act="close" title="Close" aria-label="Close">✕</button>
      </header>
      <div class="pip-count">
        <button class="pip-step" data-act="dec" title="Subtract 1" aria-label="Subtract 1">−</button>
        <span class="pip-total" data-el="total">0</span>
        <button class="pip-step" data-act="inc" title="Add 1" aria-label="Add 1">+</button>
      </div>
      <p class="pip-since" data-el="since" hidden></p>
      <p class="pip-counters" data-el="counters"></p>
      <p class="pip-key" data-el="key"></p>`;
    this.root.addEventListener("click", (e) => void this.onClick(e));
    (window as unknown as Record<string, unknown>).__pipKey = (id: number) => this.onKey(id);
    onCountNews(this.me, (news) => {
      // Keys changed for another pattern's counter are this one's too: the count keys are shared.
      if (isAbout(news, this.patternId, this.projectId)) void this.refresh();
      else void this.checkKeys().catch(() => {});
    });
    void this.paintName();
    this.status = await api.pipStatus().catch(() => null);
    await this.refresh();
  }

  private q(el: string): HTMLElement {
    return this.root.querySelector<HTMLElement>(`[data-el="${el}"]`)!;
  }

  /** The project's name, or the pattern's for its own counter. */
  private async paintName(): Promise<void> {
    let name = "";
    if (this.projectId) name = (await api.listProjects().catch(() => [])).find((p) => p.id === this.projectId)?.name ?? "";
    if (!name) name = (await api.getPattern(this.patternId).catch(() => null))?.title ?? "Row counter";
    this.q("name").textContent = name;
    this.q("name").title = name;
    document.title = `${name}: row counter`;
  }

  async refresh(): Promise<void> {
    const [counters, progress] = await Promise.all([
      api.listCounters(this.patternId, this.projectId),
      api.getProgress(this.patternId, this.projectId),
    ]);
    this.counters = counters;
    this.total = progress.totalRows;
    await this.checkKeys(counters).catch(() => {});
    this.render();
  }

  /**
   * Takes the keys anew when they were changed under the counter's ⚙: a new
   * count key, a counter given a key or one taken away.
   */
  private async checkKeys(counters?: Counter[]): Promise<void> {
    const [keys, list] = await Promise.all([api.getCountKeys(), counters ?? api.listCounters(this.patternId, this.projectId)]);
    const sign = JSON.stringify([keys.up, keys.down, ...list.filter((c) => c.hotkey).map((c) => [c.id, c.hotkey])]);
    if (this.keySign === null) {
      // The first look: the window took them as it opened.
      this.keySign = sign;
      return;
    }
    if (sign === this.keySign) return;
    this.keySign = sign;
    this.status = await api.pipKeysChanged();
    this.render();
  }

  /** A key held for the window was pressed: count what it counts. */
  onKey(id: number): Promise<void> {
    const key = this.status?.keys.find((k) => k.id === id);
    if (!key) return this.queue;
    return key.counter ? this.pressCounter(key.counter, key.step) : this.press(key.step);
  }

  /** A press of a count key or a button: counted after any before it has landed. */
  press(delta: number): Promise<void> {
    this.queue = this.queue.then(() => this.count(delta)).catch((err) => console.error("Counting failed:", err));
    return this.queue;
  }

  /** A press of a counter's own key: that counter alone, like its + (or − with Shift). */
  pressCounter(id: string, delta: number): Promise<void> {
    this.queue = this.queue.then(() => this.countOne(id, delta)).catch((err) => console.error("Counting failed:", err));
    return this.queue;
  }

  private async count(delta: number): Promise<void> {
    const outcome = await api.countRows(this.patternId, this.projectId, delta);
    playClick(delta < 0);
    if (reachedDecrease(this.counters, outcome.counters)) playDecreaseSound();
    noteCounted(this.patternId, this.projectId);
    this.apply(outcome);
    announce({ patternId: this.patternId, projectId: this.projectId ?? "", rows: delta, from: "pip", sender: this.me });
  }

  private async countOne(id: string, delta: number): Promise<void> {
    const outcome = await api.countCounter(id, delta);
    playClick(delta < 0);
    if (reachedDecrease(this.counters, outcome.counters)) playDecreaseSound();
    noteCounted(this.patternId, this.projectId);
    this.apply(outcome);
    announce({ patternId: this.patternId, projectId: this.projectId ?? "", rows: 0, nudge: delta, from: "pip", sender: this.me });
  }

  private apply(outcome: CountOutcome): void {
    this.counters = outcome.counters;
    this.total = outcome.totalRows;
    this.render();
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const act = (e.target as HTMLElement).closest<HTMLElement>("button[data-act]")?.dataset.act;
    if (act === "inc") await this.press(1);
    if (act === "dec") await this.press(-1);
    if (act === "close") await api.closeCounterPip().catch(() => window.close());
    if (act === "listen") {
      try {
        this.status = await api.setPipListening(!this.status?.listening);
      } catch (err) {
        console.error("The key could not be changed:", err);
      }
      this.render();
    }
  }

  private render(): void {
    this.q("total").textContent = String(this.total);
    this.paintSince();
    const on = this.counters.filter((c) => c.enabled);
    const due = on.filter(isDue);
    this.root.classList.toggle("pip-due", due.length > 0);
    this.q("counters").textContent = due.length
      ? `Decrease: ${due.map((c) => `${c.name}, row ${decreaseState(c)!.next}`).join(" · ")}`
      : on.map((c) => `${c.name} ${c.current}${c.target ? `/${c.target}` : ""}`).join(" · ");
    this.q("counters").hidden = !on.length;
    this.paintKey();
  }

  /**
   * "Last counted 30 seconds ago", going up each second, so a press that may
   * not have landed can be checked at a glance. The page's counter keeps the
   * same time, so a count made there shows here too.
   */
  private paintSince(): void {
    const line = this.q("since");
    const at = lastCounted(this.patternId, this.projectId);
    line.hidden = at === null;
    if (at !== null) {
      line.textContent = `Last counted ${sinceLabel(Date.now() - at)}`;
      line.title = `Last counted at ${new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })}`;
    }
    this.sinceTimer ??= window.setInterval(() => this.paintSince(), 1000);
  }

  /** What the keys do now: count, are paused, or are held by another program. */
  private paintKey(): void {
    const line = this.q("key");
    const button = this.root.querySelector<HTMLButtonElement>('[data-act="listen"]')!;
    const s = this.status;
    if (!s || (!s.keys.length && !s.unknown.length)) {
      line.textContent = "";
      line.title = "";
      button.hidden = true;
      return;
    }
    button.hidden = false;
    button.textContent = s.listening ? "⏸" : "▶";
    button.title = s.listening ? "Pause the keys, so they reach other programs again" : "Count with the keys again";
    button.setAttribute("aria-label", button.title);
    line.classList.toggle("pip-key-off", !s.listening || s.taken.length > 0 || s.unknown.length > 0);
    const plain = s.keys.filter((k) => !k.shift);
    let text: string;
    if (!s.listening) {
      const names = plain.map(keyName);
      text = `Paused: ${listed(names)} ${names.length === 1 ? "goes" : "go"} to other programs`;
    } else if (s.taken.length) {
      const names = s.keys.filter((k) => s.taken.includes(k.id)).map(keyName);
      text = `${listed(names)} ${names.length === 1 ? "is" : "are"} in use by another program. Keys: the counter's ⚙.`;
    } else if (s.unknown.length) {
      const names = s.unknown.map(keyLabel);
      text = `${listed(names)} can't count from other programs. Keys: the counter's ⚙.`;
    } else {
      text = plain
        .map((k) => {
          if (k.counter) return `${keyName(k)} ${this.counters.find((c) => c.id === k.counter)?.name ?? "counter"}`;
          return `${keyName(k)} ${k.step > 0 ? "counts" : "back"}`;
        })
        .join(" · ");
    }
    line.textContent = text;
    line.title = text;
  }

  /** Remembers where the window is, as it is moved and sized: only in the window of its own. */
  keepBounds(): void {
    let last = "";
    const note = () => {
      const b: PipBounds = { x: window.screenX, y: window.screenY, width: window.innerWidth, height: window.innerHeight };
      const text = JSON.stringify(b);
      if (text === last) return;
      last = text;
      localStorage.setItem(PIP_BOUNDS_KEY, text);
    };
    window.addEventListener("resize", note);
    // Moving a window has no event in the page: looked at now and then.
    window.setInterval(note, 1500);
  }
}

/** The window's page, from its address: `?pip=1&pattern=…&project=…`. */
export function startPip(root: HTMLElement, params: URLSearchParams): void {
  document.documentElement.classList.add("pip-window");
  const patternId = params.get("pattern") ?? "";
  const projectId = params.get("project") || null;
  const counter = new PipCounter(root, patternId, projectId);
  counter.keepBounds();
  void counter.mount();
}

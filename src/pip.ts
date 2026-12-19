import { api, type Counter, type CountOutcome, type PipBounds, type PipStatus } from "./api";
import { announce, isAbout, newSender, onCountNews } from "./counter-sync";
import { playClick } from "./reader/click";
import { keyLabel } from "./reader/keys";
import { noteCounted } from "./reader/last-count";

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

/**
 * The row counter in picture in picture: a small window on top of the
 * others, its project's name, the total with − and +, the counters that
 * are on, and the key it counts with while another program is in front.
 *
 * The backend holds the key and calls `window.__pipKey("up" | "down")` when
 * it is pressed; the buttons count the same way. Every count is told to the
 * project's page (counter-sync), which moves its line and its timer.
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
        <button class="pip-btn" data-act="listen" title="Pause the key, so it reaches other programs again"></button>
        <button class="pip-btn" data-act="close" title="Close" aria-label="Close">✕</button>
      </header>
      <div class="pip-count">
        <button class="pip-step" data-act="dec" title="Subtract 1" aria-label="Subtract 1">−</button>
        <span class="pip-total" data-el="total">0</span>
        <button class="pip-step" data-act="inc" title="Add 1" aria-label="Add 1">+</button>
      </div>
      <p class="pip-counters" data-el="counters"></p>
      <p class="pip-key" data-el="key"></p>`;
    this.root.addEventListener("click", (e) => void this.onClick(e));
    (window as unknown as Record<string, unknown>).__pipKey = (which: string) => this.press(which === "down" ? -1 : 1);
    onCountNews(this.me, (news) => {
      if (isAbout(news, this.patternId, this.projectId)) void this.refresh();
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
    this.render();
  }

  /** A press of the key or a button: counted after any before it has landed. */
  press(delta: number): Promise<void> {
    this.queue = this.queue.then(() => this.count(delta)).catch((err) => console.error("Counting failed:", err));
    return this.queue;
  }

  private async count(delta: number): Promise<void> {
    const outcome = await api.countRows(this.patternId, this.projectId, delta);
    playClick(delta < 0);
    noteCounted(this.patternId, this.projectId);
    this.apply(outcome);
    announce({ patternId: this.patternId, projectId: this.projectId ?? "", rows: delta, from: "pip", sender: this.me });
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
    const on = this.counters.filter((c) => c.enabled);
    this.q("counters").textContent = on.map((c) => `${c.name} ${c.current}${c.target ? `/${c.target}` : ""}`).join(" · ");
    this.q("counters").hidden = !on.length;
    this.paintKey();
  }

  /** What the key does now: counts, is paused, or is held by another program. */
  private paintKey(): void {
    const line = this.q("key");
    const button = this.root.querySelector<HTMLButtonElement>('[data-act="listen"]')!;
    const s = this.status;
    if (!s) {
      line.textContent = "";
      button.hidden = true;
      return;
    }
    const up = keyLabel(s.keys.up);
    const down = s.keys.down ? keyLabel(s.keys.down) : "";
    button.hidden = false;
    button.textContent = s.listening ? "⏸" : "▶";
    button.title = s.listening ? "Pause the key, so it reaches other programs again" : "Count with the key again";
    button.setAttribute("aria-label", button.title);
    line.classList.toggle("pip-key-off", !s.listening);
    if (s.taken.length) {
      const names = s.taken.map((t) => (t === "down" ? down : up)).join(" and ");
      line.textContent = `${names} ${s.taken.length > 1 ? "are" : "is"} in use by another program. Keys: the counter's ⚙.`;
    } else if (s.listening) {
      line.textContent = down ? `${up} counts · ${down} back` : `${up} counts`;
    } else {
      line.textContent = `Paused: ${up} goes to other programs`;
    }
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

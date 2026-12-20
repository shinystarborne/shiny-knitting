import { api, isLive, isRecord, projectStatusLabel, type Pattern, type Project, type ProjectInput, type Tool, type Yarn } from "../api";
import { askYesNo, say } from "../dialogs";
import { clickedOn, closeOnDispose, closestEl } from "../dom";
import { needleSources } from "./needle-ideas";
import { mountPatternPicker } from "./pattern-picker";
import { describe, tipLabel } from "./tool-filter";
import { ToolPicker } from "./tool-picker";
import { YarnIdeasPanel } from "./yarn-ideas-panel";
import { YarnPicker, type ChosenYarn } from "./yarn-picker";

export interface ProjectFormHooks {
  /** After a save or a removal; null when the project was removed. */
  onDone: (project: Project | null) => void;
  /** Finish… was pressed: the caller opens the finish dialog for it. */
  onFinish: (project: Project) => void;
}

/** What a new project (or plan) starts with: its pattern, made as a plan, a stash yarn on it, a name. */
export interface ProjectPreset {
  patternId?: string | null;
  planned?: boolean;
  yarnId?: string;
  name?: string;
  /** Started from a masterclass: knitted along with it. */
  masterclassId?: string;
  /** Done once a new project is made, before the form closes: a calculator puts its plan on the board. */
  then?: (made: Project) => Promise<void>;
}

/**
 * The add/edit dialog for a project.
 *
 * Its needles, hooks, cables and yarn are chosen here and saved with the
 * form, as one set: what is on an active project is what is in use. A
 * finished project shows what it used and what was left instead, as a record;
 * its name, pattern, dates and notes can still be corrected.
 */
export class ProjectForm {
  private root: HTMLElement;
  private editing: Project | null;
  /**
   * A new project once it has been added, though something after (its
   * masterclass) failed: Save again changes it, not adding a second.
   */
  private created: Project | null = null;
  private preset: ProjectPreset;
  /** Made or edited as a plan. */
  private plan = false;
  private hooks: ProjectFormHooks;
  private patterns: Pattern[] = [];
  private tools: Tool[] = [];
  private yarns: Yarn[] = [];
  private chosenTools = new Set<string>();
  /** Interchangeable tips it takes one of, by the tool's id. */
  private chosenTips = new Map<string, "one">();
  private chosenYarns: ChosenYarn[] = [];
  private toolPicker: ToolPicker | null = null;
  private yarnPicker: YarnPicker | null = null;
  private ideas: YarnIdeasPanel | null = null;

  constructor(root: HTMLElement, editing: Project | null, preset: ProjectPreset, hooks: ProjectFormHooks) {
    this.root = root;
    this.editing = editing;
    this.preset = preset;
    this.hooks = hooks;
  }

  async open(): Promise<void> {
    const [patterns, tools, yarns] = await Promise.all([
      api.listPatterns({}).catch(() => [] as Pattern[]),
      api.listTools().catch(() => [] as Tool[]),
      api.listYarns({}).catch(() => [] as Yarn[]),
    ]);
    this.patterns = patterns;
    this.tools = tools;
    this.yarns = yarns;
    const e = this.editing;
    this.chosenTools = new Set(e?.toolIds ?? []);
    this.chosenTips = new Map(Object.entries(e?.toolTips ?? {}));
    this.chosenYarns = (e?.yarns ?? []).map((y) => ({ id: y.id, yarnId: y.yarnId, lotId: y.lotId, plannedGrams: y.plannedGrams }));
    // A plan made from a stash yarn starts with that yarn on it.
    const presetYarn = !e && this.preset.yarnId ? yarns.find((y) => y.id === this.preset.yarnId) : undefined;
    if (presetYarn) this.chosenYarns.push({ yarnId: presetYarn.id, lotId: presetYarn.lots.length === 1 ? presetYarn.lots[0].id : null });
    // A finished or frogged project shows what it used, as a record.
    const finished = !!e && isRecord(e.status);
    // A plan: when, instead of started; its yarn, but no needles yet.
    const plan = e ? e.status === "planned" : !!this.preset.planned;
    this.plan = plan;
    const planDate = e?.planDate ? toDateInput(e.planDate) : "";
    const patternId = e ? e.patternId : (this.preset.patternId ?? null);
    const started = toDateInput(e?.startedAt ?? Date.now());

    this.root.className = "modal-backdrop";
    closeOnDispose(this.root, () => this.close());
    this.root.innerHTML = `
      <div class="modal project-form" role="dialog" aria-modal="true">
        <h2>${plan ? (e ? "Edit plan" : "Plan a project") : e ? (finished ? `${projectStatusLabel(e.status)} project` : "Edit project") : "Start a project"}</h2>
        ${plan && !e ? `<p class="hint">Not started yet: its yarn is reserved, not in use. Needles are chosen when it starts.</p>` : ""}
        ${finished ? `<p class="hint">${projectStatusLabel(e!.status)} ${escapeHtml(longDate(e!.finishedAt ?? Date.now()))}. What it used stays listed here.</p>` : ""}

        <div class="field-row">
          <div class="field">
            <span>Pattern</span>
            <div data-el="pattern-pick"></div>
          </div>
          <label class="field">
            <span>Name</span>
            <input data-f="name" value="${escapeAttr(e?.name ?? this.preset.name ?? "")}" placeholder="${escapeAttr(this.namePlaceholder(patternId))}" />
          </label>
          ${
            plan
              ? ""
              : `<label class="field">
            <span>Started</span>
            <input data-f="started" type="date" value="${started}" />
          </label>`
          }
        </div>
        ${
          plan
            ? `<div class="field-row plan-when-row">
          <label class="field"><span>When <em class="hint">roughly</em></span>
            <input data-f="plan-when" value="${escapeAttr(e?.planWhen ?? "")}" placeholder="e.g. autumn, before the baby arrives" maxlength="80" /></label>
          <label class="field"><span>Or on <em class="hint">a date</em></span>
            <input data-f="plan-date" type="date" value="${planDate}" /></label>
        </div>`
            : `<div class="field">
          <span>Needles, hooks &amp; cables</span>
          <div class="form-tools" data-el="tools"></div>
        </div>`
        }
        <div class="field">
          <span>Yarn</span>
          <div class="form-tools" data-el="yarns"></div>
          <div class="yarn-ideas" data-el="yarn-ideas" hidden></div>
        </div>

        <label class="field">
          <span>Notes</span>
          <textarea data-f="notes" placeholder="Size made, changes to the pattern, who it is for…">${escapeHtml(e?.notes ?? "")}</textarea>
        </label>

        <div class="modal-actions">
          ${e ? `<button class="ghost danger-text" data-act="remove" title="Remove this project">Remove</button>` : ""}
          <span class="spacer"></span>
          <button class="ghost" data-act="cancel">Cancel</button>
          ${e && !finished && !plan ? `<button class="ghost" data-act="finish" title="Release the needles and record the leftover yarn">Finish project…</button>` : ""}
          <button class="primary" data-act="save">${e ? "Save" : plan ? "Save plan" : "Start project"}</button>
        </div>
        <p class="form-error" data-el="error" hidden></p>
      </div>
    `;
    this.root.addEventListener("click", this.onClick);
    this.root.addEventListener("change", this.onChange);
    mountPatternPicker(this.root.querySelector<HTMLElement>('[data-el="pattern-pick"]')!, this.patterns, patternId);

    if (finished) {
      this.renderRecord();
    } else {
      const toolHost = this.root.querySelector<HTMLElement>('[data-el="tools"]');
      if (toolHost) this.toolPicker = new ToolPicker(
        toolHost,
        (id) => {
          this.chosenTools.add(id);
          // A pair with one tip on another project: this one takes the other tip.
          const t = this.tools.find((x) => x.id === id);
          if (t?.kind === "tips" && (t.uses ?? []).some((u) => u.tip && u.projectId !== this.editing?.id)) this.chosenTips.set(id, "one");
          this.renderTools();
        },
        (id) => {
          this.chosenTools.delete(id);
          this.chosenTips.delete(id);
          this.renderTools();
        },
        (id, tip) => {
          if (tip) this.chosenTips.set(id, tip);
          else this.chosenTips.delete(id);
        },
      );
      this.yarnPicker = new YarnPicker(
        this.root.querySelector<HTMLElement>('[data-el="yarns"]')!,
        (y) => {
          if (!this.chosenYarns.some((c) => c.yarnId === y.yarnId && c.lotId === y.lotId)) this.chosenYarns.push(y);
          this.renderYarns();
        },
        (i) => {
          this.chosenYarns.splice(i, 1);
          this.renderYarns();
        },
      );
      // Ideas from the pattern's yarn: Use puts them on as chosen yarn.
      this.ideas = new YarnIdeasPanel(this.root.querySelector<HTMLElement>('[data-el="yarn-ideas"]')!, (picks) => {
        for (const y of picks) {
          if (!this.chosenYarns.some((c) => c.yarnId === y.yarnId && c.lotId === y.lotId)) this.chosenYarns.push(y);
        }
        this.renderYarns();
      });
      this.ideas.setPattern(this.patterns.find((p) => p.id === patternId) ?? null, e?.size ?? "");
      this.renderYarns();
    }
  }

  private namePlaceholder(patternId: string | null): string {
    const title = this.patterns.find((p) => p.id === patternId)?.title;
    return title ? `${title} or its own name` : "e.g. Gift hat for Sam";
  }

  /**
   * The needles as they will be once saved: one taken off here shows as free,
   * not as on this project.
   */
  private renderTools(): void {
    const id = this.editing?.id;
    const view = this.tools.map((t) => {
      if (!id || this.chosenTools.has(t.id) || !(t.uses ?? []).some((u) => u.projectId === id)) return t;
      // Taken off this project and not saved yet: shown as the rest of its uses.
      const uses = t.uses.filter((u) => u.projectId !== id);
      return { ...t, uses, projectId: uses[0]?.projectId ?? null, projectName: uses[0]?.projectName ?? "" };
    });
    // The sizes to look for: the pattern's, then the chosen yarn's.
    const pattern = this.patterns.find((p) => p.id === this.value("pattern")) ?? null;
    const yarns = this.chosenYarns.map((c) => this.yarns.find((y) => y.id === c.yarnId)).filter((y): y is Yarn => !!y);
    this.toolPicker?.suggest(needleSources(pattern, yarns));
    this.toolPicker?.render(view, this.chosenTools, "None chosen.", this.chosenTips);
  }

  private renderYarns(): void {
    this.yarnPicker?.render(this.yarns, this.chosenYarns, this.editing?.name ?? "");
    this.ideas?.update(this.yarns, this.chosenYarns);
    // The yarn changes the needle sizes to look for.
    this.renderTools();
  }

  /** A finished project's record: what it used, and what was left. */
  private renderRecord(): void {
    const e = this.editing!;
    const tools = e.toolIds.map((id) => this.tools.find((t) => t.id === id)).filter((t): t is Tool => !!t);
    this.root.querySelector('[data-el="tools"]')!.innerHTML = tools.length
      ? `<ul class="tool-list record">${tools.map((t) => `<li><span>${escapeHtml(describe(t))}${e.toolTips?.[t.id] ? ` — ${tipLabel(e.toolTips[t.id])}` : ""}</span></li>`).join("")}</ul>`
      : `<p class="hint">None recorded.</p>`;
    this.root.querySelector('[data-el="yarns"]')!.innerHTML = e.yarns.length
      ? `<ul class="tool-list record">${e.yarns
          .map((y) => {
            const lot = y.dyeLot ? ` — lot ${y.dyeLot}` : "";
            const left = y.leftoverGrams === null ? "" : y.leftoverGrams === 0 ? " · used up" : ` · ${y.leftoverGrams} g left`;
            return `<li><span>${escapeHtml(`${y.yarnName}${lot}${left}`)}</span></li>`;
          })
          .join("")}</ul>`
      : `<p class="hint">None recorded.</p>`;
  }

  private onChange = (e: Event): void => {
    const el = e.target as HTMLElement;
    if (el.dataset.f === "pattern") {
      const name = this.root.querySelector<HTMLInputElement>('[data-f="name"]');
      if (name) name.placeholder = this.namePlaceholder(this.value("pattern") || null);
      this.ideas?.setPattern(this.patterns.find((p) => p.id === this.value("pattern")) ?? null, this.editing?.size ?? "");
      this.renderTools();
    }
  };

  private onClick = (e: MouseEvent): void => {
    if (clickedOn(e, this.root)) {
      this.close();
      return;
    }
    const btn = closestEl(e.target, "button[data-act]");
    if (!btn) return;
    if (btn.dataset.act === "cancel") this.close();
    if (btn.dataset.act === "save") void this.save();
    if (btn.dataset.act === "remove") void this.remove();
    if (btn.dataset.act === "finish") void this.finish();
  };

  private value(name: string): string {
    return (this.root.querySelector(`[data-f="${name}"]`) as HTMLInputElement | HTMLSelectElement | null)?.value ?? "";
  }

  private input(): ProjectInput {
    const started = this.value("started");
    const planDate = this.value("plan-date");
    return {
      planned: this.plan,
      planWhen: this.value("plan-when").trim(),
      planDate: planDate ? fromDateInput(planDate) : null,
      name: this.value("name").trim(),
      patternId: this.value("pattern") || null,
      notes: this.value("notes"),
      startedAt: started ? fromDateInput(started) : null,
      toolIds: [...this.chosenTools],
      toolTips: Object.fromEntries([...this.chosenTips].filter(([tool]) => this.chosenTools.has(tool))),
      yarns: this.chosenYarns.map((y) => ({ id: y.id ?? null, yarnId: y.yarnId, lotId: y.lotId, plannedGrams: y.plannedGrams ?? null })),
    };
  }

  private async save(): Promise<Project | null> {
    const buttons = [...this.root.querySelectorAll<HTMLButtonElement>(".modal-actions button")];
    buttons.forEach((b) => (b.disabled = true));
    try {
      const existing = this.editing ?? this.created;
      let saved = existing
        ? await api.updateProject(existing.id, this.input())
        : await api.addProject(this.input());
      // Started from a masterclass, it is knitted along with it; from a
      // pattern a masterclass goes with, along with that masterclass.
      if (!this.editing) {
        this.created = saved;
        const along = this.preset.masterclassId || (saved.patternId ? (await api.listMasterclasses().catch(() => [])).find((m) => m.patternId === saved.patternId)?.id : "");
        if (along) saved = await api.setProjectMasterclass(saved.id, along);
      }
      // The size chosen for the pattern's amounts is the size knitted.
      const size = this.ideas?.size();
      if (size && size !== saved.size) saved = await api.setProjectSize(saved.id, size);
      // Once only: a Save again after something failed changes the project, not its board.
      const then = this.preset.then;
      this.preset = { ...this.preset, then: undefined };
      if (then) {
        await then(saved).catch((err) => {
          void say(`The project was made; the plan could not be put on its board (${err instanceof Error ? err.message : String(err)}).`, "Project");
        });
      }
      this.close();
      this.hooks.onDone(saved);
      return saved;
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err));
      buttons.forEach((b) => (b.disabled = false));
      return null;
    }
  }

  /** Saves first, so what was just chosen is what finishing releases. */
  private async finish(): Promise<void> {
    const saved = await this.save();
    if (saved) this.hooks.onFinish(saved);
  }

  private async remove(): Promise<void> {
    const e = this.editing;
    if (!e) return;
    const what = isLive(e.status) ? " Its needles and yarn become free again; they are not deleted." : "";
    if (!(await askYesNo(`Remove the project “${e.name}”?${what} This cannot be undone.`, { title: "Remove project", okLabel: "Remove", danger: true }))) {
      return;
    }
    try {
      await api.deleteProject(e.id);
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err));
      return;
    }
    this.close();
    this.hooks.onDone(null);
  }

  private showError(message: string): void {
    const el = this.root.querySelector('[data-el="error"]') as HTMLElement;
    el.textContent = message;
    el.hidden = false;
  }

  private close(): void {
    this.root.removeEventListener("click", this.onClick);
    this.root.removeEventListener("change", this.onChange);
    this.root.className = "modal-backdrop hidden";
    this.root.innerHTML = "";
  }
}

/** A stored timestamp as the `YYYY-MM-DD` a date input wants. */
export function toDateInput(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * A date input's `YYYY-MM-DD` as local midnight. Date.parse reads it as UTC,
 * which west of Greenwich shows as the day before.
 */
export function fromDateInput(value: string): number {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

export function longDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}

function escapeHtml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function escapeAttr(v: string): string {
  return escapeHtml(v).replace(/"/g, "&quot;");
}

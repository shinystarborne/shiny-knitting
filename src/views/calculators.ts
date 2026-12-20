import { api, isLive, MEASUREMENTS, type Chart, type MeasureUnit, type Person, type Project, type Swatch, type Yarn } from "../api";
import { askChoice, askForm, askText, askYesNo, say } from "../dialogs";
import { closestEl } from "../dom";
import { showNotice } from "../notice";
import { cardigan, cardiganSteps, heldTogether, raglan, raglanBottomUpSteps, raglanSteps, regauge, roundYoke, roundYokeSteps, rowsFor, spreadEvenly, stitchesFor, type Gauge, type RaglanInput, type RaglanResult, type RoundYokeResult } from "./calc";
import { decode, encode, fitLoses, fitsYoke, fittedToYoke, MAX_SIDE, newGrid, normalize, type YokeFit } from "./chart";
import { drawRing } from "./chart-draw";
import { gaugeOf, gaugeSpan, latestValue, readGauge, readLength, showGauge, showLength, unitLabel } from "./measure";
import { longDate, type ProjectPreset } from "./project-form";
import { ChartList } from "./charts";
import { CrochetDiagrams } from "./crochet-diagrams";
import { familyByMetres, grouped, weightLabel } from "./yarn-weight";
import { familyByGauge, hatArea, inYarn, metresForArea, socksArea, stashFor, sweaterArea } from "./yarn-need";
import { figureCaption, measureFigure } from "./measure-figures";
import { HEELS, sock, sockSteps, TOES, type HeelKey, type SockDirection, type SockInput, type ToeKey } from "./socks";
import { DECREASES, everyRounds, hat, HAT_STITCHES, hatSteps, MAX_RIB, type Crown, type DecreaseKey, type HatInput, type HatResult } from "./hat";
import { stepList } from "./steps";

/** The save list's choice that starts a project for what was worked out. */
const NEW_PROJECT = "new-project";

type Calc = "raglan" | "yoke" | "socks" | "hat" | "size" | "evenly" | "regauge" | "held" | "charts" | "crochet";

const CALCS: { key: Calc; label: string; hint: string }[] = [
  { key: "raglan", label: "Raglan sweater", hint: "Top-down, bottom-up, or a cardigan" },
  { key: "yoke", label: "Round yoke (lopapeysa)", hint: "Top-down, in the round" },
  { key: "socks", label: "Socks", hint: "Cuff-down or toe-up, with a choice of heels" },
  { key: "hat", label: "Hat", hint: "Stocking stitch or a rib, with a choice of crowns" },
  { key: "size", label: "Stitches for a size", hint: "Cast on for a width, rows for a length" },
  { key: "evenly", label: "Increase or decrease evenly", hint: "Spread across a row or round" },
  { key: "regauge", label: "Re-gauge a pattern", hint: "From the pattern's gauge to another" },
  { key: "held", label: "Yarns held together", hint: "Two or more strands knitted as one" },
  { key: "charts", label: "Charts", hint: "Colourwork or lace, or a round yoke's" },
  { key: "crochet", label: "Crochet diagrams", hint: "Rounds or rows, drawn in crochet symbols" },
];

/** A round yoke's depth over the armhole's, in cm: it covers the shoulders too. */
const YOKE_OVER_ARMHOLE = 2;
const YOKE_DEPTH_HINT = "Underarm up to the neck, at the front: a little more than the armhole depth (filled in as that + 2 cm)";

/** How loose the body is, in cm over the chest. */
const FITS = [
  { key: "fitted", label: "Fitted (no ease)", ease: 0 },
  { key: "classic", label: "Classic (+5 cm)", ease: 5 },
  { key: "relaxed", label: "Relaxed (+10 cm)", ease: 10 },
  { key: "oversized", label: "Oversized (+20 cm)", ease: 20 },
];

/** The raglan's fields: what each is, in cm, and where a person's measurements fill it from. */
const RAGLAN_FIELDS: { key: keyof RaglanInput; label: string; hint?: string; from?: string; start?: number }[] = [
  { key: "chest", label: "Chest", from: "chest" },
  { key: "upperArm", label: "Upper arm", from: "upper_arm" },
  { key: "wrist", label: "Wrist", from: "wrist" },
  { key: "neck", label: "Neck", from: "neck" },
  { key: "yokeDepth", label: "Armhole depth", hint: "Top of the shoulder to the underarm: the yoke's depth", from: "armhole_depth" },
  { key: "armLength", label: "Arm length", hint: "Underarm to wrist, cuff included", from: "arm_length" },
  { key: "bodyLength", label: "Body length", hint: "Underarm to hem, hem rib included", start: 35 },
];
/** The drawing of how each of a garment's measurements is taken (measure-figures.ts). */
const GARMENT_FIGURES: Record<string, string> = { chest: "chest", upperArm: "upper_arm", wrist: "wrist", neck: "neck", yokeDepth: "armhole_depth", armLength: "arm_length", bodyLength: "body_length" };
/** The socks' fields a person's measurements fill. */
const SOCK_FIELDS: { key: string; label: string; hint?: string; from?: string; start?: number }[] = [
  { key: "footAround", label: "Around the foot", hint: "A tape round the widest part of the foot, just behind the toes", from: "foot_around" },
  { key: "footLength", label: "Foot length", hint: "From the back of the heel to the tip of the longest toe", from: "foot_length" },
];

/** The hat's field a person's measurements fill. */
const HAT_FIELDS: { key: string; label: string; hint?: string; from?: string; start?: number }[] = [
  { key: "head", label: "Head", hint: "Round the forehead, just above the ears", from: "head" },
];

/** A heel that is worked one way only, and its fellow the other way. */
const HEEL_OTHER_WAY: Partial<Record<HeelKey, HeelKey>> = { flap: "gusset-up", "gusset-up": "flap" };

/** The ribs a garment's counts are fitted to, by the stitches in a repeat. */
const RIBS = [
  { sts: 2, label: "1x1 (k1, p1)" },
  { sts: 4, label: "2x2 (k2, p2)" },
  { sts: 0, label: "Any count" },
];

const EASE_FIELDS: { key: keyof RaglanInput; label: string; hint: string; start: number }[] = [
  { key: "bodyEase", label: "Body ease", hint: "Added to the chest; the fit sets it", start: 5 },
  { key: "sleeveEase", label: "Sleeve ease", hint: "Added to the upper arm", start: 4 },
  { key: "wristEase", label: "Wrist ease", hint: "Added to the wrist", start: 2 },
  { key: "neckEase", label: "Neck ease", hint: "Added to the neck, so it goes over the head", start: 10 },
  { key: "underarm", label: "Underarm cast-on", hint: "Cast on at each underarm when the sleeves are set aside", start: 5 },
  { key: "neckRib", label: "Neckband", hint: "Rib depth", start: 2.5 },
  { key: "hemRib", label: "Hem rib", hint: "Rib depth", start: 5 },
  { key: "cuffRib", label: "Cuff", hint: "Rib depth", start: 5 },
  { key: "backNeck", label: "Back neck raised by", hint: "Short rows across the back, so the neck sits higher behind than in front: 0 for none, about 2 is usual", start: 0 },
];

/** The most different yarns the held-together form takes. */
const HELD_MAX_YARNS = 6;

/** A stash yarn's name, its brand first. */
const yarnLabel = (y: Yarn): string => [y.brand, y.name].filter(Boolean).join(" ");

/** A stash yarn's metres per 100 g, from its ball band. */
const metresPer100 = (y: Yarn): number => Math.round((y.metresPerBall * 100) / y.gramsPerBall);

/**
 * What was typed, kept while the app is open, so going to another tab and
 * back, or between calculators, loses nothing. Lengths are kept in cm and
 * gauges per 10 cm, as typed into the page's own fields.
 */
const kept: { calc: Calc; values: Record<string, string>; unit: MeasureUnit | null; forProject: { id: string; name: string } | null } = { calc: "raglan", values: {}, unit: null, forProject: null };

/**
 * Opens a calculator for a project, from its board: Save is set to put the
 * result there, and the tab says so, with the way back.
 */
export function openCalculatorFor(calc: string, project: { id: string; name: string }): void {
  if (CALCS.some((c) => c.key === calc)) kept.calc = calc as Calc;
  kept.forProject = { id: project.id, name: project.name };
}

/** The tab opened as itself again, for no project. */
export function leaveProject(): void {
  kept.forProject = null;
}

/** Which calculator the tab opens on next: the charts, coming back from one. */
export function openCalculatorsOn(calc: Calc): void {
  kept.calc = calc;
}

/** Where a chart opened goes back to: the charts, or the round yoke it was opened from. */
let chartFrom: Calc = "charts";

/** Where the chart being opened goes back to, said once. */
export function takeChartReturn(): Calc {
  const from = chartFrom;
  chartFrom = "charts";
  return from;
}

/**
 * What the round yoke calculator wants of its chart, top-down: the neck's
 * stitches in each repeat from row 0, and from each increase round (counted
 * as the calculator counts its rounds, from 1 after the neckband) the next.
 */
export function yokeFitOf(r: RoundYokeResult, gauge: Gauge): YokeFit | null {
  const c = r.chart;
  if (!c) return null;
  const sections = [{ row: 0, sts: c.perRepeat[c.perRepeat.length - 1] }];
  for (const round of r.rounds) {
    sections.push({ row: Math.max(sections[sections.length - 1].row + 1, round.atRound - 1), sts: round.to / c.repeats });
  }
  return { repeats: c.repeats, height: Math.min(MAX_SIDE, Math.max(r.yokeRounds, sections[sections.length - 1].row + 1)), sections, gauge: { sts: gauge.sts, rows: gauge.rows } };
}

/**
 * The Calculators tab: a top-down raglan from someone's measurements and a
 * swatch, and the small sums of every day -- stitches for a size, increasing
 * evenly, a pattern at another gauge. Results come as numbers and as written
 * steps, which copy, or go onto a project's board. The charts (colourwork and lace) are
 * listed here too (see charts.ts).
 */
export class CalculatorsView {
  private screen: HTMLElement;
  private root!: HTMLElement;
  private main!: HTMLElement;
  private people: Person[] = [];
  private swatches: Swatch[] = [];
  private projects: Project[] = [];
  /** The stash's yarns with metres and grams per ball, to add as strands. */
  private yarns: Yarn[] = [];
  /** Every yarn in the stash, for what would do for a garment's yarn. */
  private stash: Yarn[] = [];
  private unit: MeasureUnit = "cm";
  /**
   * The latest result as text, for Copy and Save; a garment's or socks' with
   * its steps apart too, to be saved as a checklist.
   */
  private plan: { title: string; text: string; intro?: string; steps?: string[] } | null = null;
  /** The round yoke charts, to knit a yoke from. */
  private charts: Chart[] = [];
  /** What the round yoke worked out wants of its chart, for Fit the chart. */
  private yokeFit: YokeFit | null = null;

  constructor(screen: HTMLElement) {
    this.screen = screen;
  }

  async mount(): Promise<void> {
    let yarns: Yarn[];
    let charts: Chart[];
    // A list that cannot be read leaves the constructors working without it,
    // and says so: an empty list that is really unread would offer a second
    // of a person, or no swatch, as if there were none.
    let unread = false;
    const or = <T,>(read: Promise<T>, none: T): Promise<T> =>
      read.catch(() => {
        unread = true;
        return none;
      });
    [this.people, this.swatches, this.projects, this.unit, yarns, charts] = await Promise.all([
      or(api.listPeople(), [] as Person[]),
      or(api.listSwatches(), [] as Swatch[]),
      or(api.listProjects(), [] as Project[]),
      api.getMeasureUnit().catch(() => "cm" as const),
      or(api.listYarns(), [] as Yarn[]),
      or(api.listCharts(), [] as Chart[]),
    ]);
    if (unread) showNotice("Not everything could be read: people, swatches, projects, yarns or charts may be missing here.");
    this.charts = charts.filter((c) => c.data.kind === "yoke");
    this.stash = yarns;
    if (kept.values.chart && !this.charts.some((c) => c.id === kept.values.chart)) kept.values.chart = "";
    // One of each yarn, by brand and name: its colours are the same thickness.
    const seen = new Set<string>();
    this.yarns = yarns
      .filter((y) => y.metresPerBall > 0 && y.gramsPerBall > 0)
      .filter((y) => {
        const k = `${y.brand}|${y.name}`.toLowerCase();
        return seen.has(k) ? false : (seen.add(k), true);
      })
      .sort((a, b) => `${a.brand} ${a.name}`.localeCompare(`${b.brand} ${b.name}`));
    // Remembered lengths and gauges are as typed, in the unit of the time:
    // read in another they would be wrong, so a change of unit starts afresh.
    if (kept.unit && kept.unit !== this.unit) kept.values = {};
    kept.unit = this.unit;
    this.root = document.createElement("div");
    this.root.className = "library calculators";
    this.root.innerHTML = `
      <header class="lib-bar"><h1>Constructors</h1>${
        kept.forProject
          ? `<div class="calc-for" data-el="calc-for">For <b>${esc(kept.forProject.name)}</b>: Save puts the result on its board. <button class="ghost" data-act="back-to-project">← Back to ${esc(kept.forProject.name)}</button></div>`
          : ""
      }</header>
      <div class="lib-body">
        <aside class="filters calc-nav">
          ${CALCS.map((c) => `<button class="calc-pick" data-calc="${c.key}"><b>${c.label}</b><span>${c.hint}</span></button>`).join("")}
        </aside>
        <main class="calc-main"></main>
      </div>
    `;
    this.screen.appendChild(this.root);
    this.main = this.root.querySelector(".calc-main")!;
    this.root.addEventListener("click", (e) => void this.onClick(e));
    this.root.addEventListener("input", (e) => this.onInput(e));
    this.root.addEventListener("change", (e) => this.onChange(e));
    // How to take the measurement being typed: its drawing beside the fields.
    this.root.addEventListener("focusin", (e) => {
      const key = (e.target as HTMLElement).dataset?.k;
      const box = this.root.querySelector<HTMLElement>('[data-el="calc-how"]');
      if (box && key && GARMENT_FIGURES[key] && box.dataset.key !== key) {
        box.dataset.key = key;
        box.innerHTML = howToMeasure(GARMENT_FIGURES[key]);
      }
    });
    this.show(kept.calc);
  }

  // ---------- fields ----------

  /** A remembered value, else the start value: a length in the chosen unit, as shown. */
  private lengthValue(key: string, start?: number): string {
    const v = kept.values[key];
    if (v !== undefined) return v;
    return start !== undefined ? showLength(start, this.unit) : "";
  }

  private lengthField(key: string, label: string, hint = "", start?: number): string {
    return `
      <label class="field calc-field" title="${esc(hint)}">
        <span>${esc(label)} <em class="hint">${unitLabel(this.unit)}</em></span>
        <input data-k="${key}" data-kind="length" inputmode="decimal" value="${esc(this.lengthValue(key, start))}" />
      </label>`;
  }

  /** Reads a field: a length into cm, a gauge into per 10 cm, else a number. NaN when it is not one. */
  private num(key: string): number {
    const el = this.main.querySelector<HTMLInputElement>(`[data-k="${key}"]`);
    if (!el) return Number.NaN;
    if (el.dataset.kind === "length") return readLength(el.value, this.unit);
    if (el.dataset.kind === "gauge") return readGauge(el.value, this.unit);
    const t = el.value.trim().replace(",", ".").replace("−", "-");
    return t ? Number(t) : 0;
  }

  /** The gauge picker: one of your swatches, or typed in. */
  private gaugeBlock(prefix = "", title = "Gauge", rowsOptional = false): string {
    const chosen = kept.values[`${prefix}swatch`] ?? "";
    const usable = this.swatches.filter((s) => gaugeOf(s).sts);
    const span = gaugeSpan(this.unit);
    return `
      <div class="calc-gauge">
        <label class="field">
          <span>${esc(title)}</span>
          <select data-k="${prefix}swatch">
            <option value="">Typed in</option>
            ${usable
              .map((s) => {
                const g = gaugeOf(s);
                const label = `${showGauge(g.sts, this.unit)} × ${showGauge(g.rows, this.unit) || "?"} on ${s.needleMm} mm · ${s.yarnName || "yarn"}${s.stitch ? ` · ${s.stitch}` : ""}`;
                return `<option value="${esc(s.id)}" ${s.id === chosen ? "selected" : ""}>${esc(label)}</option>`;
              })
              .join("")}
          </select>
        </label>
        <div class="field-row calc-pair">
          <label class="field"><span>Stitches <em class="hint">per ${span}</em></span>
            <input data-k="${prefix}sts" data-kind="gauge" inputmode="decimal" value="${esc(kept.values[`${prefix}sts`] ?? "")}" placeholder="e.g. 22" /></label>
          <label class="field"><span>Rows <em class="hint">per ${span}${rowsOptional ? ", optional" : ""}</em></span>
            <input data-k="${prefix}rows" data-kind="gauge" inputmode="decimal" value="${esc(kept.values[`${prefix}rows`] ?? "")}" placeholder="e.g. 30" /></label>
        </div>
        ${usable.length ? "" : `<p class="hint">Swatches logged in the Stash can be picked here.</p>`}
      </div>`;
  }

  private gauge(prefix = ""): Gauge {
    return { sts: this.num(`${prefix}sts`), rows: this.num(`${prefix}rows`) };
  }

  // ---------- the calculators ----------

  private show(calc: Calc): void {
    kept.calc = calc;
    for (const b of this.root.querySelectorAll<HTMLElement>(".calc-pick")) b.classList.toggle("on", b.dataset.calc === calc);
    if (calc === "raglan" || calc === "yoke") this.main.innerHTML = this.garmentForm(calc);
    if (calc === "socks") this.main.innerHTML = this.sockForm();
    if (calc === "hat") this.main.innerHTML = this.hatForm();
    if (calc === "size") this.main.innerHTML = this.sizeForm();
    if (calc === "evenly") this.main.innerHTML = this.evenlyForm();
    if (calc === "regauge") this.main.innerHTML = this.regaugeForm();
    if (calc === "held") this.main.innerHTML = this.heldForm();
    if (calc === "charts") {
      this.main.innerHTML = "";
      void new ChartList(this.main).mount();
    }
    if (calc === "crochet") {
      // A host of its own: its listeners go with it when another constructor is chosen.
      this.main.innerHTML = `<div class="crochet-host"></div>`;
      void new CrochetDiagrams(this.main.firstElementChild as HTMLElement, kept.forProject).mount();
    }
    this.calculate();
  }

  /** The raglan's and the round yoke's form: the same measurements and fit, the yoke's own choices besides. */
  private garmentForm(kind: "raglan" | "yoke"): string {
    const fit = kept.values.fit ?? "classic";
    const yoke = kind === "yoke";
    const fields = RAGLAN_FIELDS.map((f) => (yoke && f.key === "yokeDepth" ? { ...f, label: "Yoke depth", hint: YOKE_DEPTH_HINT } : f));
    const increases = kept.values.increases ?? "3";
    return `
      <div class="calc-grid">
        <section class="calc-inputs">
          <h2>${yoke ? "Round yoke" : "Raglan sweater"} <span class="hint">${yoke ? "lopapeysa, top-down, in the round" : workedHint(kept.values.direction)}</span></h2>
          ${
            yoke
              ? ""
              : `<label class="field">
            <span>Worked</span>
            <select data-k="direction">
              <option value="down" ${kept.values.direction !== "up" ? "selected" : ""}>Top-down: from the neck</option>
              <option value="up" ${kept.values.direction === "up" ? "selected" : ""}>Bottom-up: body and sleeves first, joined for the yoke</option>
              <option value="flat" ${kept.values.direction === "flat" ? "selected" : ""}>Flat, as a cardigan: open at the front, with bands</option>
            </select>
          </label>
          <div class="calc-fields" data-el="cardigan" ${kept.values.direction === "flat" ? "" : "hidden"}>
            ${this.lengthField("bandWidth", "Front band width", "How wide each front band is, picked up along the front edge", 2.5)}
            <label class="field calc-field" title="Buttonholes on the right band; 0 for none"><span>Buttons</span>
              <input data-k="buttons" inputmode="numeric" value="${esc(kept.values.buttons ?? "6")}" /></label>
          </div>`
          }
          <label class="field" title="A person from People: their latest measurements fill the fields below">
            <span>For</span>
            <select data-k="person">
              <option value="">Measurements typed in</option>
              ${this.people.map((p) => `<option value="${esc(p.id)}" ${kept.values.person === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            </select>
          </label>
          <p class="hint calc-person-note" data-el="person-note">${esc(this.personNote())}</p>
          ${this.gaugeBlock()}
          <h3>Measurements</h3>
          <div class="calc-measure">
            <div class="calc-fields">${fields.map((f) => this.lengthField(f.key, f.label, f.hint, f.start)).join("")}</div>
            <aside class="calc-how" data-el="calc-how" aria-live="polite">${howToMeasure("chest")}</aside>
          </div>
          <div class="calc-person-save">
            <button class="ghost" data-act="save-measurements" title="Save these measurements to People, dated today, for the chosen person or a new one">Save to People…</button>
            <span class="hint" data-el="people-saved"></span>
          </div>
          ${
            yoke
              ? `<h3>Yoke</h3>
          <div class="calc-fields">
            <label class="field calc-field" title="Three is the classic; more makes a rounder yoke"><span>Increase rounds</span>
              <select data-k="increases">${[3, 4, 5, 6].map((n) => `<option value="${n}" ${String(n) === increases ? "selected" : ""}>${n}</option>`).join("")}</select></label>
            <label class="field calc-field" title="The yoke pattern's repeat, so every count fits it: 1 for none" data-el="repeat-field" ${this.yokeChart() ? "hidden" : ""}><span>Pattern repeat</span>
              <input data-k="repeat" inputmode="numeric" value="${esc(kept.values.repeat ?? "1")}" /></label>
          </div>
          <div class="calc-yoke-chart">
            <label class="field" title="A round yoke chart: its repeat goes round the yoke, narrowing to the neck, and the counts are fitted to it"><span>Yoke chart</span>
              <select data-k="chart">
                <option value="">None: a pattern repeat typed in</option>
                ${this.charts.map((c) => `<option value="${esc(c.id)}" ${c.id === kept.values.chart ? "selected" : ""}>${esc(`${c.name}: a ${c.data.width}-stitch repeat`)}</option>`).join("")}
              </select></label>
            <button class="ghost" data-act="new-yoke-chart" title="A round yoke chart made for this yoke, to draw the colourwork on">+ New yoke chart…</button>
          </div>`
              : ""
          }
          <h3>Fit</h3>
          <label class="field">
            <span>How loose</span>
            <select data-k="fit">${FITS.map((f) => `<option value="${f.key}" ${f.key === fit ? "selected" : ""}>${f.label}</option>`).join("")}</select>
          </label>
          <label class="field" title="Stitch counts at the neck, hem and cuffs are fitted to the rib, so it comes out even">
            <span>Rib</span>
            <select data-k="rib">${RIBS.map((r) => `<option value="${r.sts}" ${String(r.sts) === (kept.values.rib ?? "2") ? "selected" : ""}>${r.label}</option>`).join("")}</select>
          </label>
          <div class="calc-fields">${EASE_FIELDS.map((f) => this.lengthField(f.key, f.label, f.hint, f.start)).join("")}</div>
        </section>
        <section class="calc-results" data-el="results"></section>
      </div>`;
  }

  /** The socks' form: which way, the foot, the gauge, the heel and toe, the leg. */
  private sockForm(): string {
    const dir: SockDirection = kept.values.sockDir === "up" ? "up" : "down";
    const heels = HEELS.filter((h) => h.ways.includes(dir));
    const heel = heels.find((h) => h.key === kept.values.sockHeel) ?? heels[0];
    kept.values.sockHeel = heel.key;
    const toe = kept.values.sockToe ?? "wedge";
    return `
      <div class="calc-grid">
        <section class="calc-inputs">
          <h2>Socks <span class="hint">${dir === "up" ? "toe-up" : "cuff-down"}, in the round</span></h2>
          <label class="field">
            <span>Worked</span>
            <select data-k="sockDir">
              <option value="down" ${dir === "down" ? "selected" : ""}>Cuff-down: from the cuff to the toe</option>
              <option value="up" ${dir === "up" ? "selected" : ""}>Toe-up: from the toe to the cuff</option>
            </select>
          </label>
          <label class="field" title="A person from People: their foot measurements fill the fields below">
            <span>For</span>
            <select data-k="person">
              <option value="">Measurements typed in</option>
              ${this.people.map((p) => `<option value="${esc(p.id)}" ${kept.values.person === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            </select>
          </label>
          <p class="hint calc-person-note" data-el="person-note">${esc(this.personNote())}</p>
          ${this.gaugeBlock()}
          <h3>The foot</h3>
          <p class="hint">Measured standing, with weight on the foot.</p>
          <div class="calc-foot">
            ${SOCK_FIELDS.map((f) => `<div class="calc-foot-one" data-figure="${f.from}">${measureFigure(f.from!, 104)}<div>${this.lengthField(f.key, f.label, f.hint, f.start)}<p class="hint">${esc(figureCaption(f.from!))}</p></div></div>`).join("")}
          </div>
          <div class="calc-person-save">
            <button class="ghost" data-act="save-measurements" title="Save the foot measurements to People, dated today, for the chosen person or a new one">Save to People…</button>
            <span class="hint" data-el="people-saved"></span>
          </div>
          <h3>The sock</h3>
          <label class="field">
            <span>Heel</span>
            <select data-k="sockHeel">${heels.map((h) => `<option value="${h.key}" ${h.key === heel.key ? "selected" : ""}>${esc(h.label)}</option>`).join("")}</select>
          </label>
          <p class="hint" data-el="heel-hint">${esc(heel.hint)}</p>
          <div class="calc-fields">
            <label class="field calc-field"><span>Toe</span>
              <select data-k="sockToe">${TOES.map((t) => `<option value="${t.key}" ${t.key === toe ? "selected" : ""} title="${esc(t.hint)}">${esc(t.label)}</option>`).join("")}</select></label>
            <label class="field calc-field"><span>Rib</span>
              <select data-k="sockRib">${RIBS.filter((r) => r.sts).map((r) => `<option value="${r.sts}" ${String(r.sts) === (kept.values.sockRib ?? "4") ? "selected" : ""}>${r.label}</option>`).join("")}</select></label>
            <label class="field calc-field" title="How much smaller the sock is than the foot, for a snug fit: 10% is usual, less for thick yarn"><span>Negative ease <em class="hint">%</em></span>
              <input data-k="sockEase" inputmode="decimal" value="${esc(kept.values.sockEase ?? "10")}" /></label>
            ${this.lengthField("sockShorter", "Shorter than the foot", "The sock's foot is a little shorter than the foot, so it does not bag at the toe", 1)}
            ${this.lengthField("sockLeg", "Leg", "From the top of the heel to the cuff's edge, the cuff included", 15)}
            ${this.lengthField("sockCuff", "Cuff", "The rib's depth", 3)}
          </div>
        </section>
        <section class="calc-results" data-el="results"></section>
      </div>`;
  }

  /** The hat's form: who it is for, the gauge, the head, the stitch pattern, the decreases and the fit. */
  private hatForm(): string {
    const pattern = kept.values.hatStitch ?? "2x2";
    const custom = !HAT_STITCHES.some((s) => s.key === pattern);
    const dec = DECREASES.find((d) => d.key === kept.values.hatDec) ?? DECREASES[0];
    const head = HAT_FIELDS[0];
    return `
      <div class="calc-grid">
        <section class="calc-inputs">
          <h2>Hat <span class="hint">a beanie, from the brim up, in the round</span></h2>
          <label class="field" title="A person from People: their head measurement fills the field below">
            <span>For</span>
            <select data-k="person">
              <option value="">Measurements typed in</option>
              ${this.people.map((p) => `<option value="${esc(p.id)}" ${kept.values.person === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            </select>
          </label>
          <p class="hint calc-person-note" data-el="person-note">${esc(this.personNote())}</p>
          ${this.gaugeBlock("", "Gauge", true)}
          <p class="hint">Measured in the hat's own stitch pattern, a rib gently stretched. Without rows the crown's depth is estimated.</p>
          <h3>The head</h3>
          <div class="calc-foot">
            <div class="calc-foot-one" data-figure="head">${measureFigure("head", 104)}<div>${this.lengthField(head.key, head.label, head.hint)}<p class="hint">${esc(figureCaption("head"))}</p></div></div>
          </div>
          <div class="calc-person-save">
            <button class="ghost" data-act="save-measurements" title="Save the head measurement to People, dated today, for the chosen person or a new one">Save to People…</button>
            <span class="hint" data-el="people-saved"></span>
          </div>
          <h3>The hat</h3>
          <div class="calc-fields">
            <label class="field calc-field"><span>Stitch pattern</span>
              <select data-k="hatStitch">
                ${HAT_STITCHES.map((s) => `<option value="${s.key}" ${s.key === pattern ? "selected" : ""}>${esc(s.label)}</option>`).join("")}
                <option value="custom" ${custom ? "selected" : ""}>Another rib…</option>
              </select></label>
            ${
              custom
                ? `<label class="field calc-field" title="Knit stitches in each repeat of the rib"><span>Knits</span>
                    <input data-k="hatKnits" inputmode="numeric" value="${esc(kept.values.hatKnits ?? "2")}" /></label>
                  <label class="field calc-field" title="Purl stitches in each repeat of the rib"><span>Purls</span>
                    <input data-k="hatPurls" inputmode="numeric" value="${esc(kept.values.hatPurls ?? "2")}" /></label>`
                : ""
            }
            <label class="field calc-field calc-field-wide" title="How a crown in sections is decreased"><span>Decreases</span>
              <select data-k="hatDec">${DECREASES.map((d) => `<option value="${d.key}" ${d.key === dec.key ? "selected" : ""}>${esc(d.label)}</option>`).join("")}</select></label>
            <label class="field calc-field" title="How much smaller the hat is than the head, so it stays on: 10% is usual, more for a loose rib"><span>Negative ease <em class="hint">%</em></span>
              <input data-k="hatEase" inputmode="decimal" value="${esc(kept.values.hatEase ?? "10")}" /></label>
            ${this.lengthField("hatHeight", "Height", "From the brim's edge to the top of the crown. Left empty, it comes from the head.")}
          </div>
          <p class="hint" data-el="dec-hint">${esc(dec.hint)}. Used by a crown in sections.</p>
        </section>
        <section class="calc-results" data-el="results"></section>
      </div>`;
  }

  private sizeForm(): string {
    return `
      <div class="calc-grid">
        <section class="calc-inputs">
          <h2>Stitches for a size</h2>
          ${this.gaugeBlock()}
          <div class="calc-fields">
            ${this.lengthField("width", "Width", "How wide the piece is to be")}
            ${this.lengthField("length", "Length", "How long, for the rows (optional)")}
            <label class="field calc-field" title="The stitch pattern's repeat: 2x2 rib is a multiple of 4"><span>A multiple of</span>
              <input data-k="multiple" inputmode="numeric" value="${esc(kept.values.multiple ?? "1")}" /></label>
            <label class="field calc-field" title="Stitches added to the repeats, e.g. 2 for edge stitches"><span>plus</span>
              <input data-k="plus" inputmode="numeric" value="${esc(kept.values.plus ?? "0")}" /></label>
          </div>
        </section>
        <section class="calc-results" data-el="results"></section>
      </div>`;
  }

  private evenlyForm(): string {
    const round = (kept.values.round ?? "round") === "round";
    return `
      <div class="calc-grid">
        <section class="calc-inputs">
          <h2>Increase or decrease evenly</h2>
          <div class="calc-fields">
            <label class="field calc-field"><span>Stitches now</span>
              <input data-k="now" inputmode="numeric" value="${esc(kept.values.now ?? "")}" placeholder="e.g. 96" /></label>
            <label class="field calc-field" title="More, or fewer with a minus: 8, or −8"><span>Change by</span>
              <input data-k="change" inputmode="numeric" value="${esc(kept.values.change ?? "")}" placeholder="8, or −8" /></label>
            <label class="field calc-field"><span>Worked</span>
              <select data-k="round">
                <option value="round" ${round ? "selected" : ""}>In the round</option>
                <option value="flat" ${round ? "" : "selected"}>Flat</option>
              </select></label>
          </div>
        </section>
        <section class="calc-results" data-el="results"></section>
      </div>`;
  }

  /** How many yarns the held-together form shows when they are not one yarn held more than once: two at least. */
  private heldYarnCount(): number {
    return Math.max(2, Math.min(HELD_MAX_YARNS, Number(kept.values.heldYarns) || 2));
  }

  private heldForm(): string {
    const same = kept.values.heldSame === "1";
    const count = same ? 1 : this.heldYarnCount();
    const names = ["Yarn", "Second yarn", "Third yarn", "Fourth yarn", "Fifth yarn", "Sixth yarn"];
    return `
      <div class="calc-grid">
        <section class="calc-inputs">
          <h2>Yarns held together</h2>
          <p class="hint">Strands knitted as one yarn, and the thickness they make, in metres per 100 g.</p>
          ${this.heldYarnRow(0, names[0])}
          <label class="calc-check"><input type="checkbox" data-k="heldSame" ${same ? "checked" : ""} />
            <span>The same yarn, held more than once</span></label>
          ${
            same
              ? `<div class="calc-fields">
            <label class="field calc-field" title="How many strands of the yarn are knitted as one"><span>Strands</span>
              <input data-k="heldTimes" inputmode="numeric" value="${esc(kept.values.heldTimes ?? "2")}" /></label>
          </div>`
              : `${Array.from({ length: count - 1 }, (_, i) => this.heldYarnRow(i + 1, names[i + 1])).join("")}
          ${count < HELD_MAX_YARNS ? `<div><button class="ghost" data-act="held-add">+ Another yarn</button></div>` : ""}`
          }
          <div class="calc-fields">
            <label class="field calc-field" title="Length of the held-together yarn needed, if known; each strand is needed in the same length"><span>Metres needed <em class="hint">optional</em></span>
              <input data-k="heldNeed" inputmode="decimal" value="${esc(kept.values.heldNeed ?? "")}" placeholder="e.g. 800" /></label>
            <label class="field calc-field" title="The yarn it is to match, as for the rest of the project: within 10% is close enough"><span>Yarn to match <em class="hint">m/100 g, optional</em></span>
              <input data-k="heldMatch" inputmode="decimal" value="${esc(kept.values.heldMatch ?? "")}" placeholder="e.g. 200" /></label>
          </div>
        </section>
        <section class="calc-results" data-el="results"></section>
      </div>`;
  }

  /** One yarn of the held-together form: its metres per 100 g, typed or taken from a stash yarn; past the second, removable. */
  private heldYarnRow(i: number, name: string): string {
    const picked = kept.values[`heldStash${i}`] ?? "";
    return `
      <div class="calc-held-yarn">
        <label class="field calc-field"><span>${esc(name)} <em class="hint">m/100 g</em></span>
          <input data-k="held${i}" inputmode="decimal" value="${esc(kept.values[`held${i}`] ?? "")}" placeholder="e.g. 400" /></label>
        ${
          this.yarns.length
            ? `<label class="field"><span>From the stash <em class="hint">optional</em></span>
          <select data-k="heldStash${i}">
            <option value="">Typed in</option>
            ${this.yarns.map((y) => `<option value="${esc(y.id)}" ${y.id === picked ? "selected" : ""}>${esc(`${yarnLabel(y)}: ${metresPer100(y)} m/100 g`)}</option>`).join("")}
          </select></label>`
            : ""
        }
        ${i >= 2 ? `<button class="ghost calc-held-remove" data-act="held-remove" data-row="${i}" title="Remove this yarn" aria-label="Remove this yarn">×</button>` : ""}
      </div>`;
  }

  /** A held-together yarn's name: the stash yarn picked for it, else its metres per 100 g. */
  private heldName(i: number, m: number): string {
    const yarn = this.yarns.find((y) => y.id === kept.values[`heldStash${i}`]);
    return yarn ? `${yarnLabel(yarn)}, ${m} m/100 g` : `${m} m/100 g`;
  }

  private heldResult(): string {
    const same = kept.values.heldSame === "1";
    const first = this.num("held0");
    this.need(first > 0, same ? "The yarn's metres per 100 g needed, e.g. 800." : "The first yarn's metres per 100 g needed, e.g. 800.");
    if (same) return this.heldSameResult(first);
    const picked = Array.from({ length: this.heldYarnCount() }, (_, i) => ({ i, m: this.num(`held${i}`) })).filter((y) => y.m > 0);
    this.need(picked.length > 1, "The second yarn's metres per 100 g needed: typed in, or picked from the stash.");
    const strands = picked.map((y) => y.m);
    const held = heldTogether(strands)!;
    const m = Math.round(held.metres);
    const weight = familyByMetres(held.metres);
    const need = this.num("heldNeed");
    const rows = picked.map((y, k) => [
      this.heldName(y.i, y.m),
      `${held.grams[k].toFixed(1)} g`,
      need > 0 ? `${need} m: ${Math.ceil((need * 100) / y.m)} g` : "",
    ]);
    const text = `${strands.length} yarns held together (${strands.join(", ")} m/100 g) make ${m} m/100 g: ${weight.label}.`;
    this.plan = {
      title: "Yarns held together",
      text: [text, ...picked.map((y, k) => `${this.heldName(y.i, y.m)}: ${held.grams[k].toFixed(1)} g in every 100 g${need > 0 ? `; for ${need} m, ${Math.ceil((need * 100) / y.m)} g` : ""}`)].join("\n"),
    };
    return `${this.resultHead("Held together")}
      <p class="calc-big"><b>${m} m/100 g</b> <span class="hint">${esc(`${weight.label} (${weight.aka}), on ${weight.needles} needles`)}</span></p>
      ${table(rows.map((r) => (need > 0 ? r : r.slice(0, 2))), need > 0 ? ["Yarn", "In 100 g", "For the length needed"] : ["Yarn", "In 100 g"])}
      ${this.heldCompare(held.metres)}
      <p class="hint">A metre of held-together yarn weighs the sum of a metre of each strand. A swatch is recommended: held strands knit up a little thicker than a single yarn of the same weight.</p>
      ${this.actions()}`;
  }

  /** One yarn held more than once: a strand count's share of its metres, and how much of it a length takes. */
  private heldSameResult(yarn: number): string {
    const times = this.num("heldTimes");
    this.need(Number.isInteger(times) && times >= 2, "Strands needed: 2 or more.");
    const metres = heldTogether(Array<number>(times).fill(yarn))!.metres;
    const m = Math.round(metres);
    const weight = familyByMetres(metres);
    const need = this.num("heldNeed");
    const name = this.heldName(0, yarn);
    const lines = [
      `${times} strands of ${name} held together make ${m} m/100 g: ${weight.label}.`,
      need > 0 ? `For ${need} m held together: ${need * times} m of the yarn, ${Math.ceil((need * times * 100) / yarn)} g.` : "",
    ].filter(Boolean);
    this.plan = { title: "Yarns held together", text: lines.join("\n") };
    return `${this.resultHead("Held together")}
      <p class="calc-big"><b>${m} m/100 g</b> <span class="hint">${esc(`${weight.label} (${weight.aka}), on ${weight.needles} needles`)}</span></p>
      <p>${esc(`${times} strands of ${name}.`)}${need > 0 ? `<br />${esc(lines[1])}` : ""}</p>
      ${this.heldCompare(metres)}
      <p class="hint">A swatch is recommended: held strands knit up a little thicker than a single yarn of the same weight.</p>
      ${this.actions()}`;
  }

  /** Against the yarn to match, if one is given: within 10% is close enough. */
  private heldCompare(metres: number): string {
    const match = this.num("heldMatch");
    const diff = match > 0 ? ((metres - match) / match) * 100 : null;
    if (diff === null) return "";
    const close = Math.abs(diff) <= 10;
    const how = Math.abs(diff) < 0.5 ? "the same" : `${Math.abs(Math.round(diff))}% ${diff > 0 ? "thinner" : "thicker"}`;
    return `<p class="${close ? "hint" : "calc-warnings-p"}">${esc(
      `Against ${match} m/100 g it is ${how}: ${close ? "close enough, within 10%." : "more than 10% apart, so it knits up differently. Change a yarn or the number of strands."}`,
    )}</p>`;
  }

  private regaugeForm(): string {
    const span = gaugeSpan(this.unit);
    return `
      <div class="calc-grid">
        <section class="calc-inputs">
          <h2>Re-gauge a pattern</h2>
          <div class="calc-gauge">
            <span class="field-label">The pattern's gauge</span>
            <div class="field-row calc-pair">
              <label class="field"><span>Stitches <em class="hint">per ${span}</em></span>
                <input data-k="psts" data-kind="gauge" inputmode="decimal" value="${esc(kept.values.psts ?? "")}" placeholder="e.g. 20" /></label>
              <label class="field"><span>Rows <em class="hint">per ${span}</em></span>
                <input data-k="prows" data-kind="gauge" inputmode="decimal" value="${esc(kept.values.prows ?? "")}" placeholder="e.g. 28" /></label>
            </div>
          </div>
          ${this.gaugeBlock()}
          <label class="field">
            <span>The pattern's counts</span>
            <input data-k="counts" value="${esc(kept.values.counts ?? "")}" placeholder="Stitches or rows, e.g. 96, 104, 112" />
          </label>
          <label class="field calc-field"><span>Counts are</span>
            <select data-k="countsAre">
              <option value="sts" ${(kept.values.countsAre ?? "sts") === "sts" ? "selected" : ""}>Stitches</option>
              <option value="rows" ${kept.values.countsAre === "rows" ? "selected" : ""}>Rows</option>
            </select></label>
        </section>
        <section class="calc-results" data-el="results"></section>
      </div>`;
  }

  // ---------- working it out ----------

  private len = (cm: number): string => `${showLength(Math.round(cm * 10) / 10, this.unit)} ${unitLabel(this.unit)}`;

  private calculate(): void {
    const out = this.main.querySelector<HTMLElement>('[data-el="results"]');
    if (!out) return;
    this.plan = null;
    const calc = kept.calc;
    try {
      if (calc === "raglan") out.innerHTML = this.raglanResult();
      if (calc === "yoke") out.innerHTML = this.yokeResult();
      if (calc === "socks") out.innerHTML = this.sockResult();
      if (calc === "hat") out.innerHTML = this.hatResult();
      if (calc === "size") out.innerHTML = this.sizeResult();
      if (calc === "evenly") out.innerHTML = this.evenlyResult();
      if (calc === "regauge") out.innerHTML = this.regaugeResult();
      if (calc === "held") out.innerHTML = this.heldResult();
      if (calc === "yoke") this.drawYokeChart(out);
    } catch (err) {
      out.innerHTML = `<p class="calc-wait">${esc(err instanceof Error ? err.message : String(err))}</p>`;
    }
  }

  /** Stops a calculation that is missing something, saying what. */
  private need(ok: boolean, what: string): void {
    if (!ok) throw new Error(what);
  }

  private needGauge(g: Gauge, rows = true): void {
    this.need(g.sts > 0, `Gauge needed: pick a swatch, or type the stitches per ${gaugeSpan(this.unit)}.`);
    if (rows) this.need(g.rows > 0, `Rows per ${gaugeSpan(this.unit)} needed too: lengths are counted in rows.`);
  }

  /** The raglan's or round yoke's input, as typed; a field that is not a length stops it. */
  private garmentInput(): RaglanInput {
    const g = this.gauge();
    this.needGauge(g);
    const input = { gauge: g } as RaglanInput;
    for (const f of [...RAGLAN_FIELDS, ...EASE_FIELDS]) {
      const v = this.num(f.key);
      this.need(!Number.isNaN(v), `${f.label} must be a length.`);
      (input as unknown as Record<string, number>)[f.key] = v;
    }
    input.rib = Number(kept.values.rib ?? "2");
    return input;
  }

  /** Keeps a garment's steps as text, for Copy and Save, under a heading saying what and for whom. */
  private keepPlan(what: string, input: RaglanInput, finished: { chest: number; upperArm: number; neck: number }, steps: string[]): void {
    const person = this.people.find((p) => p.id === kept.values.person);
    const title = `${what}${person ? ` for ${person.name}` : ""}, ${longDate(Date.now())}`;
    const g = input.gauge;
    const intro = `Gauge ${showGauge(g.sts, this.unit)} sts × ${showGauge(g.rows, this.unit)} rows per ${gaugeSpan(this.unit)}. Finished chest ${this.len(finished.chest)}, upper arm ${this.len(finished.upperArm)}, neck ${this.len(finished.neck)}.`;
    this.plan = {
      title,
      text: [title, intro, "", ...steps.map((s, i) => `${i + 1}. ${s}`)].join("\n"),
      intro,
      steps,
    };
  }

  /** The yoke chart chosen to knit the yoke from, if there is one. */
  private yokeChart(): Chart | undefined {
    return this.charts.find((c) => c.id === kept.values.chart);
  }

  private yokeResult(): string {
    this.yokeFit = null;
    const input = this.garmentInput();
    const chart = this.yokeChart();
    const repeat = chart ? 1 : this.num("repeat");
    this.need(!Number.isNaN(repeat), "The pattern repeat is a number of stitches: 1 for none.");
    const r = roundYoke(input, Number(kept.values.increases ?? 3), repeat || 1, chart?.data.width ?? 0);
    if ("error" in r) throw new Error(r.error);
    const p = r.pieces;
    const steps = roundYokeSteps(r, input, this.len, chart?.name ?? "");
    this.keepPlan("Round yoke", input, r.finished, steps);
    this.yokeFit = yokeFitOf(r, input.gauge);
    return `
      ${this.resultHead("The numbers")}
      ${table([
        ["Cast on", `${r.neckRibSts}`, `neck ${this.len(r.finished.neck)}`],
        ...(r.neckRibSts !== r.castOn ? [["After the neckband", `${r.neckRibSts} → ${r.castOn}`, "for the yoke"]] : []),
        ...(r.chart ? [["Chart repeat", `${r.chart.repeats} times round`, `${r.chart.perRepeat[r.chart.perRepeat.length - 1]} sts each at the neck, ${r.chart.perRepeat[0]} at the underarm`]] : []),
        ...r.rounds.map((y, n) => [`Increase round ${n + 1}`, `${y.from} → ${y.to}`, `at ${this.len(y.atCm)} (round ${y.atRound})${r.chart ? ` · ${y.from / r.chart.repeats} → ${y.to / r.chart.repeats} a repeat` : ""}`]),
        ...(r.adjust ? [["To split evenly", `${r.adjust.from} → ${r.adjust.to}`, "at the underarm"]] : []),
        ["Yoke", `${r.yokeRounds} rounds`, this.len(r.finished.yokeDepth)],
        ["At the split", `${p.front} back, ${p.front} front`, `${p.sleeve} each sleeve`],
        ["Underarm cast-on", `${p.underarmSts}`, "at each side"],
        ["Body", `${p.body}`, `chest ${this.len(r.finished.chest)}`],
        ["Sleeve", `${p.upperArmSts} → ${p.wristSts}`, `${this.len(r.finished.upperArm)} → ${this.len(r.finished.wrist)}`],
      ])}
      ${this.yarnHtml(metresForArea(sweaterArea(r.finished, input), input.gauge), input.gauge)}
      ${r.warnings.length ? `<ul class="calc-warnings">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      ${chart && this.yokeFit ? this.yokeChartHtml(chart, this.yokeFit) : ""}
      <h3>Steps</h3>
      <ol class="calc-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      ${this.actions()}`;
  }

  /** The yoke chart in the results: the yoke from above, as fitted, and whether the chart is so yet. */
  private yokeChartHtml(chart: Chart, fit: YokeFit): string {
    const g = decode(chart.data);
    normalize(g);
    const fitted = fitsYoke(g, fit);
    const neck = fit.sections[0].sts;
    return `
      <h3>Yoke chart</h3>
      <div class="calc-chart">
        <canvas class="calc-chart-ring" data-el="yoke-ring" title="The yoke from above, knitted from the chart fitted to it"></canvas>
        <div class="calc-chart-text">
          <p><b>${esc(chart.name)}</b>: a ${g.width}-stitch repeat, ${fit.repeats} times round, ${neck} stitches in each at the neck; ${fit.height} rounds.</p>
          ${
            fitted
              ? `<p class="hint" data-el="chart-fitted">The chart matches this yoke: same rounds, repeats and increase rounds.</p>`
              : `<p class="calc-warnings-p" data-el="chart-unfitted">The chart does not match this yoke yet${g.height !== fit.height ? ` (${g.height} rounds, not ${fit.height})` : ""}. Fitting gives it these counts; what is drawn stays.</p>`
          }
          <div class="calc-chart-actions">
            ${fitted ? "" : `<button class="primary" data-act="fit-chart">Fit the chart</button>`}
            <button class="ghost" data-act="open-yoke-chart" title="Open the chart to draw on it (← Round yoke returns here)">Draw on the chart ↗</button>
          </div>
        </div>
      </div>`;
  }

  /** Draws the yoke from above, as the chart fitted to it would be. */
  private drawYokeChart(out: HTMLElement): void {
    const canvas = out.querySelector<HTMLCanvasElement>('[data-el="yoke-ring"]');
    const chart = this.yokeChart();
    if (!canvas || !chart || !this.yokeFit) return;
    drawRing(canvas, fittedToYoke(decode(chart.data), this.yokeFit), 220);
  }

  /** Gives the chart this yoke's rounds, repeats and increase rounds, asking first if drawn rounds would go. */
  private async fitChart(): Promise<void> {
    const chart = this.yokeChart();
    const fit = this.yokeFit;
    if (!chart || !fit) return;
    const g = decode(chart.data);
    normalize(g);
    const lost = fitLoses(g, fit);
    if (lost) {
      const ok = await askYesNo(
        `The yoke has ${fit.height} rounds and the chart ${g.height}. Fitting removes the chart's last ${g.height - fit.height} rounds (nearest the underarm); ${lost} of them have colourwork.`,
        { title: "Fit the chart", okLabel: "Fit", danger: true },
      );
      if (!ok) return;
    }
    try {
      const saved = await api.updateChart(chart.id, chart.name, encode(fittedToYoke(g, fit)));
      this.charts = this.charts.map((c) => (c.id === saved.id ? saved : c));
      this.calculate();
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Fit the chart");
    }
  }

  /** A round yoke chart for this yoke: its repeat asked for, made already fitted. */
  private async newYokeChart(): Promise<void> {
    const typed = Math.round(this.num("repeat"));
    const answer = await askForm(
      [
        { label: "Name", placeholder: "e.g. Snowflake yoke" },
        { label: "Stitches in the repeat", value: String(typed > 1 ? typed : 12), type: "number" },
      ],
      { title: "New yoke chart", okLabel: "Make the chart" },
    );
    if (!answer) return;
    const width = Math.round(Number(answer["Stitches in the repeat"]));
    if (!(width >= 2 && width <= MAX_SIDE)) return say(`A repeat must be 2 to ${MAX_SIDE} stitches.`, "New yoke chart");
    try {
      const chart = await api.addChart(answer.Name.trim() || "Yoke", encode(newGrid({ kind: "yoke", width, height: 40, repeats: 1 })));
      this.charts = [chart, ...this.charts];
      kept.values.chart = chart.id;
      this.show("yoke");
      // Made for this yoke when it can be worked out: else as it is, to fit later.
      if (this.yokeFit) await this.fitChart();
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "New yoke chart");
    }
  }

  private raglanResult(): string {
    const input = this.garmentInput();
    const r = raglan(input);
    if ("error" in r) throw new Error(r.error);
    if (kept.values.direction === "flat") return this.cardiganResult(input);
    const up = kept.values.direction === "up";
    const steps = up ? raglanBottomUpSteps(r, input, this.len) : raglanSteps(r, input, this.len);
    this.keepPlan(up ? "Raglan, bottom-up" : "Raglan", input, r.finished, steps);
    const numbers = up
      ? table([
          ["Body cast on", `${r.body}`, `chest ${this.len(r.finished.chest)}`],
          ["Sleeve cast on", `${r.wristSts} → ${r.upperArmSts}`, `${this.len(r.finished.wrist)} → ${this.len(r.finished.upperArm)}`],
          ["Underarm on hold", `${r.underarmSts}`, "at each side, body and sleeve"],
          ["At the join", `${r.front} back, ${r.front} front`, `${r.sleeve} each sleeve`],
          ["Decrease rounds", `${Math.max(r.bodyIncreases, r.sleeveIncreases)}`, scheduleUp(r)],
          ["Yoke", `${r.yokeRounds} rounds`, this.len(r.finished.yokeDepth)],
          ["At the neck", `${r.castOn}`, `${r.front0} back and front, ${r.sleeve0} each sleeve; neck ${this.len(r.finished.neck)}`],
          ...(r.neckRibSts !== r.castOn ? [["Neckband", `${r.castOn} → ${r.neckRibSts}`, "for the rib"]] : []),
        ])
      : "";
    return `
      ${this.resultHead("The numbers")}
      ${numbers || table([
        ["Cast on", `${r.neckRibSts}`, `neck ${this.len(r.finished.neck)}`],
        ...(r.neckRibSts !== r.castOn ? [["After the neckband", `${r.neckRibSts} → ${r.castOn}`, "for the yoke"]] : []),
        ["At the start", `${r.front0} back, ${r.front0} front`, `${r.sleeve0} each sleeve`],
        ["Increase rounds", `${Math.max(r.bodyIncreases, r.sleeveIncreases)}`, schedule(r)],
        ["Yoke", `${r.yokeRounds} rounds`, this.len(r.finished.yokeDepth)],
        ["At the split", `${r.front} back, ${r.front} front`, `${r.sleeve} each sleeve`],
        ["Underarm cast-on", `${r.underarmSts}`, "at each side"],
        ["Body", `${r.body}`, `chest ${this.len(r.finished.chest)}`],
        ["Sleeve", `${r.upperArmSts} → ${r.wristSts}`, `${this.len(r.finished.upperArm)} → ${this.len(r.finished.wrist)}`],
      ])}
      ${this.yarnHtml(metresForArea(sweaterArea(r.finished, input), input.gauge), input.gauge)}
      ${r.warnings.length ? `<ul class="calc-warnings">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      <h3>Steps</h3>
      <ol class="calc-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      ${this.actions()}`;
  }

  /** The raglan worked flat, as a cardigan: its own numbers and steps. */
  private cardiganResult(input: RaglanInput): string {
    const band = this.num("bandWidth");
    const c = cardigan(input, band, Math.max(0, Math.round(this.num("buttons"))));
    if ("error" in c) throw new Error(c.error);
    const r = c.r;
    const steps = cardiganSteps(c, input, this.len);
    this.keepPlan("Raglan cardigan", input, r.finished, steps);
    return `
      ${this.resultHead("The numbers")}
      ${table([
        ["Cast on", `${c.castOn}`, `${c.front0} each front, ${r.front0} back, ${r.sleeve0} each sleeve`],
        ["Increase rows", `${Math.max(r.bodyIncreases, r.sleeveIncreases)}`, scheduleFlat(r)],
        ["Yoke", `${r.yokeRounds} rows`, this.len(r.finished.yokeDepth)],
        ["At the split", `${c.front} each front, ${r.front} back`, `${r.sleeve} each sleeve`],
        ["Underarm cast-on", `${r.underarmSts}`, "at each side"],
        ["Body", `${c.body}`, `chest ${this.len(r.finished.chest)}, with the bands`],
        ...(c.hemRibSts !== c.body ? [["Hem rib", `${c.body} → ${c.hemRibSts}`, "on the row before it"]] : []),
        ["Sleeve", `${r.upperArmSts} → ${r.wristSts}`, `${this.len(r.finished.upperArm)} → ${this.len(r.finished.wrist)}`],
        ["Front bands", `${c.bandPickUp} each`, `${c.bandRows} rows; ${c.buttons ? `${c.buttons} buttonholes` : "no buttonholes"}`],
        ["Neckband", `${c.neckPickUp}`, `${r.neckRibRounds} rows`],
      ])}
      ${this.yarnHtml(metresForArea(sweaterArea(r.finished, { ...input, bandWidth: band }), input.gauge), input.gauge)}
      ${c.warnings.length ? `<ul class="calc-warnings">${c.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      <h3>Steps</h3>
      <ol class="calc-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      ${this.actions()}`;
  }

  private sockResult(): string {
    const lengths = { footAround: this.num("footAround"), footLength: this.num("footLength"), shorter: this.num("sockShorter"), leg: this.num("sockLeg"), cuff: this.num("sockCuff") };
    for (const [k, v] of Object.entries(lengths)) this.need(!Number.isNaN(v), `The ${k === "footAround" ? "measurement around the foot" : k === "footLength" ? "foot length" : k === "shorter" ? "shortening" : k} must be a length.`);
    const input: SockInput = {
      gauge: this.gauge(),
      ...lengths,
      ease: this.num("sockEase"),
      direction: kept.values.sockDir === "up" ? "up" : "down",
      heel: (kept.values.sockHeel ?? "flap") as HeelKey,
      toe: (kept.values.sockToe ?? "wedge") as ToeKey,
      rib: Number(kept.values.sockRib ?? "4"),
    };
    const r = sock(input);
    if ("error" in r) throw new Error(r.error);
    const steps = sockSteps(r, input, this.len);
    const h = r.heel;
    const heelName = HEELS.find((x) => x.key === h.key)!.label;
    const up = input.direction === "up";
    const toeRow = up ? `${r.toe.end} → ${r.sts}` : `${r.sts} → ${r.toe.end}`;
    const heelRows: (string | number)[][] =
      h.key === "flap"
        ? [
            ["Heel flap", `${h.sts} sts`, `${h.flapRows} rows`],
            ["Heel turn", `${h.sts} → ${h.turnSts}`, `${h.turnRows} rows`],
            ["Gusset", `${h.pickUp} picked up each side`, `${h.gusset} decrease rounds, every other round`],
          ]
        : h.key === "gusset-up"
          ? [
              ["Gusset", `${r.half} → ${r.half + 2 * h.gusset} on the sole`, `${h.gusset} increase rounds, every other round`],
              ["Heel turn", `${h.sts} sts`, `${h.sides} double stitches each side, ${h.middle} between`],
              ["Heel flap", `${h.flapRows} rows`, `back to ${r.sts}`],
            ]
          : h.key === "afterthought"
            ? [["Heel", `${h.pickedUp} → ${h.shaping!.end}`, `waste yarn over ${h.sts}; shaped as a wedge toe, ${this.len(h.cm)}`]]
            : [["Heel", `${h.sts} sts`, `${h.sides} ${h.key === "fish-lips" ? "twin" : "double"} stitches each side, ${h.middle} between${h.between ? `, ${h.between} round${h.between > 1 ? "s" : ""} between the halves` : ""}`]];
    const person = this.people.find((p) => p.id === kept.values.person);
    const title = `Socks${person ? ` for ${person.name}` : ""}, ${longDate(Date.now())}`;
    const g = input.gauge;
    const intro = `${up ? "Toe-up" : "Cuff-down"}, ${heelName.toLowerCase()}, ${TOES.find((t) => t.key === input.toe)!.label.toLowerCase()}. Gauge ${showGauge(g.sts, this.unit)} sts × ${showGauge(g.rows, this.unit)} rows per ${gaugeSpan(this.unit)}. ${r.sts} stitches: ${this.len(r.finished.around)} round, for a foot of ${this.len(input.footAround)}.`;
    this.plan = {
      title,
      text: [title, intro, "", ...steps.map((s, i) => `${i + 1}. ${s}`)].join("\n"),
      intro,
      steps,
    };
    return `
      ${this.resultHead("The numbers")}
      ${table([
        ["Stitches", `${r.sts}`, `${this.len(r.finished.around)} round, ${Math.round(input.ease)}% smaller than the foot`],
        ["Heel and instep", `${r.half} and ${r.half}`, "half each"],
        ...(up ? [["Toe", toeRow, `${r.toe.rounds} rounds, ${this.len(r.toe.cm)}`]] : [["Cuff", `${r.cuffRounds} rounds`, this.len(input.cuff)], ["Leg", `${r.legRounds} rounds`, `${this.len(input.leg)} with the cuff`]]),
        ...heelRows,
        ["Foot", this.len(r.footCm), `knit to ${this.len(r.footToCm)} ${up ? "from the toe's tip" : h.key === "afterthought" ? "from the waste yarn" : "from the back of the heel"}`],
        ...(up ? [["Leg", `${r.legRounds} rounds`, `then ${r.cuffRounds} rounds of rib: ${this.len(input.leg)}`]] : [["Toe", toeRow, `${r.toe.rounds} rounds, ${this.len(r.toe.cm)}`]]),
      ])}
      ${this.yarnHtml(metresForArea(socksArea(r, input), input.gauge), input.gauge)}
      ${r.warnings.length ? `<ul class="calc-warnings">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      <h3>Steps</h3>
      <ol class="calc-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      ${this.actions()}`;
  }

  /** The hat's input, as typed; a field that is not a length or a number stops it. */
  private hatInput(): HatInput {
    const preset = HAT_STITCHES.find((x) => x.key === (kept.values.hatStitch ?? "2x2"));
    const knits = preset ? preset.knits : this.num("hatKnits");
    const purls = preset ? preset.purls : this.num("hatPurls");
    // Another rib is a rib: stocking stitch is in the list already.
    if (!preset) this.need(Number.isInteger(knits) && knits >= 1 && knits <= MAX_RIB && Number.isInteger(purls) && purls >= 1 && purls <= MAX_RIB, `The rib: 1 to ${MAX_RIB} knits and 1 to ${MAX_RIB} purls, whole stitches.`);
    const head = this.num("head");
    const height = this.num("hatHeight");
    this.need(!Number.isNaN(head), "The head must be a length.");
    this.need(!Number.isNaN(height), "The height must be a length, or left empty.");
    const ease = this.num("hatEase");
    this.need(!Number.isNaN(ease), "Negative ease is a percentage: 10 is usual.");
    const g = this.gauge();
    return {
      gauge: { sts: g.sts, rows: Number.isNaN(g.rows) ? 0 : g.rows },
      head,
      ease,
      height,
      knits,
      purls,
      sts: Number(kept.values.hatSts) || 0,
      crown: kept.values.hatCrown ?? "",
      decrease: (DECREASES.find((d) => d.key === kept.values.hatDec)?.key ?? "k2tog") as DecreaseKey,
    };
  }

  private hatResult(): string {
    const input = this.hatInput();
    const r = hat(input);
    if ("error" in r) throw new Error(r.error);
    const steps = hatSteps(r, input, this.len);
    const g = input.gauge;
    const rib = input.purls > 0;
    const patternName = rib ? `${input.knits}x${input.purls} rib` : "Stocking stitch";
    const dec = DECREASES.find((d) => d.key === input.decrease)!;
    const crownName = `${r.crown.label.toLowerCase()}${r.crown.kind === "wedge" ? `, ${dec.label.toLowerCase()}` : ""}`;
    const about = r.rowsGuessed ? "about " : "";
    const person = this.people.find((p) => p.id === kept.values.person);
    const title = `Hat${person ? ` for ${person.name}` : ""}, ${longDate(Date.now())}`;
    const gaugeText = `${showGauge(g.sts, this.unit)} sts${r.rowsGuessed ? "" : ` × ${showGauge(g.rows, this.unit)} rows`} per ${gaugeSpan(this.unit)}`;
    const intro = `${patternName}, the crown ${crownName}. Gauge ${gaugeText}. ${r.sts} stitches: ${this.len(r.around)} round, for a head of ${this.len(input.head)}.`;
    this.plan = { title, text: [title, intro, "", ...steps.map((s, i) => `${i + 1}. ${s}`)].join("\n"), intro, steps };
    const easeSaid = r.ease >= 0 ? `${Math.round(r.ease)}% smaller than the head` : `${Math.round(-r.ease)}% bigger than the head`;
    return `
      ${this.resultHead("The numbers")}
      ${table([
        ["Stitches", `${r.sts}`, `${this.len(r.around)} round, ${easeSaid}${r.sts !== r.fromHead ? `; chosen, the head gives ${r.fromHead}` : ""}`],
        ...(rib ? [["Repeats", `${r.repeats}`, `of k${input.knits}, p${input.purls}`]] : []),
        ["Height", this.len(r.height), r.heightFromHead ? "from the head" : "as typed"],
        ["Before the crown", this.len(r.bodyCm), r.bodyRounds !== null ? `from the cast-on edge, about ${r.bodyRounds} rounds` : "from the cast-on edge"],
        ["Crown", `${r.sts} → ${r.crown.end}`, `${r.crown.label}: ${r.crown.rounds} rounds, ${about}${this.len(r.crownCm)} deep`],
      ])}
      <h3>Crowns for ${r.sts} stitches</h3>
      <div class="hat-crowns" data-el="crowns">${r.crowns.map((c) => this.crownCard(c, r, input)).join("")}</div>
      ${this.hatCounts(r)}
      ${this.yarnHtml(metresForArea(hatArea(r), { sts: g.sts, rows: r.rowsPerCm * 10 }), { sts: g.sts, rows: r.rowsPerCm * 10 })}
      ${r.warnings.length ? `<ul class="calc-warnings">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      <h3>Steps</h3>
      <ol class="calc-steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      ${this.actions()}`;
  }

  /** One crown to choose: drawn from above, how deep it is, and how it decreases. */
  private crownCard(c: Crown, r: HatResult, input: HatInput): string {
    const each = DECREASES.find((d) => d.key === input.decrease)?.each ?? 1;
    const first = c.steps[0];
    const how =
      c.kind === "rib"
        ? "the purls narrowed, then the knits: the rib runs to the top"
        : c.kind === "wedge"
          ? `${c.sections * each} fewer ${first ? everyRounds(first.every) : "each round"}, then more often`
          : "k2tog all round, every other round: soft gathers";
    const on = c.id === r.crown.id;
    return `<button class="hat-crown${on ? " on" : ""}" data-act="hat-crown" data-crown="${esc(c.id)}" aria-pressed="${on}">
      ${crownPicture(c, input)}
      <b>${esc(c.label)}</b>
      <span>${c.rounds} rounds, ${r.rowsGuessed ? "about " : ""}${esc(this.len(c.rounds / r.rowsPerCm))} deep</span>
      <span>${esc(how)}</span>
    </button>`;
  }

  /** A repeat or two either way, with the crowns in sections each has, to cast on instead. */
  private hatCounts(r: HatResult): string {
    const pct = (e: number) => (e >= 0 ? `${Math.round(e)}% smaller` : `${Math.round(-e)}% bigger`);
    return `
      <p class="hint">Other counts, and the crowns in sections each has:</p>
      <div class="hat-counts" data-el="counts">
        ${r.nearby
          .map(
            (n) => `<button class="ghost hat-count" data-act="hat-sts" data-sts="${n.sts}" title="Cast on ${n.sts} instead"><b>${n.sts}</b> ${esc(this.len(n.around))}, ${pct(n.ease)} · ${n.wedges.length ? `${n.wedges.join(", ")} sections` : "no sections"}</button>`,
          )
          .join("")}
        ${r.sts !== r.fromHead ? `<button class="ghost hat-count" data-act="hat-sts" data-sts="">Back to ${r.fromHead}, from the head</button>` : ""}
      </div>`;
  }

  private sizeResult(): string {
    const g = this.gauge();
    const width = this.num("width");
    const length = this.num("length");
    const multiple = this.num("multiple") || 1;
    const plus = this.num("plus") || 0;
    this.need(width > 0 || length > 0, "Width, length, or both needed.");
    this.needGauge(g, length > 0);
    const rows: [string, string, string][] = [];
    const lines: string[] = [];
    if (width > 0) {
      const s = stitchesFor(width, g, multiple, plus);
      const repeat = multiple > 1 || plus ? ` (a multiple of ${multiple}${plus ? ` plus ${plus}` : ""})` : "";
      rows.push(["Stitches", `${s.count}`, `${this.len(s.cm)} wide${repeat}`]);
      lines.push(`Cast on ${s.count} stitches for ${this.len(width)}${repeat}: it measures ${this.len(s.cm)}.`);
    }
    if (length > 0) {
      const r = rowsFor(length, g);
      rows.push(["Rows", `${r.count}`, `${this.len(r.cm)} long`]);
      lines.push(`Knit ${r.count} rows for ${this.len(length)}: they measure ${this.len(r.cm)}.`);
    }
    this.plan = { title: "Stitches for a size", text: lines.join("\n") };
    return `${this.resultHead("The numbers")}${table(rows)}<p class="calc-say">${lines.map(esc).join("<br />")}</p>${this.actions()}`;
  }

  private evenlyResult(): string {
    const now = this.num("now");
    const change = this.num("change");
    this.need(now > 0, "Current stitch count needed.");
    this.need(!!change && !Number.isNaN(change), "Number to increase (8) or decrease (−8) needed.");
    const round = (kept.values.round ?? "round") === "round";
    const s = spreadEvenly(now, change, round);
    if ("error" in s) throw new Error(s.error);
    const what = change > 0 ? `Increase ${change}` : `Decrease ${-change}`;
    const text = `${what} evenly ${round ? "in the round" : "across the row"}: ${s.text} ${s.to} stitches.`;
    this.plan = { title: what, text };
    return `${this.resultHead(`${what}, ${now} → ${s.to}`)}
      <p class="calc-big">${esc(s.text)}</p>
      <p class="hint">${round ? "Repeat between the stars as many times as it says; the round ends with the last." : "The row starts and ends with plain knitting, so no shaping falls at the edge."} M1 is make one; k2tog is knit two together.</p>
      ${this.actions()}`;
  }

  private regaugeResult(): string {
    const pattern = { sts: this.num("psts"), rows: this.num("prows") };
    const mine = this.gauge();
    const rowsMode = kept.values.countsAre === "rows";
    const key = rowsMode ? "rows" : "sts";
    this.need(pattern[key] > 0, `Pattern's ${rowsMode ? "rows" : "stitches"} per ${gaugeSpan(this.unit)} needed.`);
    this.need(mine[key] > 0, `Own ${rowsMode ? "rows" : "stitches"} per ${gaugeSpan(this.unit)} needed: pick a swatch, or type it.`);
    const counts = (kept.values.counts ?? "").split(/[,;\s]+/).map(Number).filter((n) => n > 0);
    this.need(counts.length > 0, `Pattern's ${rowsMode ? "row" : "stitch"} counts needed, e.g. 96, 104, 112.`);
    const lines = counts.map((c) => ({ c, ...regauge(c, pattern[key], mine[key]) }));
    const unit = rowsMode ? "rows" : "sts";
    this.plan = {
      title: "Pattern at a new gauge",
      text: lines.map((l) => `${l.c} ${unit} → ${l.mine} ${unit} (${this.len(l.patternCm)}; as written it would be ${this.len(l.asWrittenCm)})`).join("\n"),
    };
    return `${this.resultHead("At the new gauge")}
      ${table(
        lines.map((l) => [`${l.c} ${unit}`, `${l.mine} ${unit}`, `${this.len(l.patternCm)}; as written ${this.len(l.asWrittenCm)}`]),
        ["Pattern", "New", rowsMode ? "Length" : "Width"],
      )}
      <p class="hint">Knit the new count for the pattern's size. Knitted as written at the new gauge, it comes out at the size in the last column.</p>
      ${this.actions()}`;
  }

  /**
   * How much yarn it takes, by the gauge, with a tenth to spare: in the
   * swatch's own yarn, when it is from the stash, in grams and balls; and the
   * stash's yarns of its weight, which have enough and how many balls short
   * the others are. Said in the plan to copy or save, too.
   */
  private yarnHtml(metres: number, g: Gauge): string {
    const swatch = this.swatches.find((s) => s.id === kept.values.swatch);
    const own = swatch?.yarnId ? (this.stash.find((y) => y.id === swatch.yarnId) ?? null) : null;
    const need = inYarn(metres, own);
    const family = own?.yarnWeightFamily || familyByGauge(g.sts);
    const label = weightLabel(family);
    const fits = stashFor(need.metres, this.stash, family).slice(0, 6);
    const name = (y: Yarn) => `${[y.brand, y.name].filter(Boolean).join(" ")}${y.colourway ? ` (${y.colourway})` : ""}`;
    const balls = (n: number) => `${n} ball${n === 1 ? "" : "s"}`;
    const inOwn = own && need.balls !== null ? `${need.grams !== null ? `${grouped(need.grams)} g, ` : ""}${balls(need.balls)} of ${name(own)}` : "";
    const yarnLine = `Yarn: about ${grouped(need.metres)} m, with 10% extra${inOwn ? `: ${inOwn}` : ""}.`;
    if (this.plan) this.plan.text += `\n\n${yarnLine}`;
    if (this.plan?.intro !== undefined) this.plan.intro += ` ${yarnLine}`;
    return `
      <h3>Yarn</h3>
      <p class="calc-big" data-el="yarn-need"><b>About ${grouped(need.metres)} m</b> <span class="hint">at this gauge, with 10% extra</span></p>
      ${
        inOwn
          ? `<p data-el="yarn-own">In the swatch's yarn: <b>${esc(inOwn)}</b>${own!.metresLeft ? ` <span class="hint">(${grouped(Math.round(own!.metresLeft))} m of it in the stash)</span>` : ""}</p>`
          : `<p class="hint">Pick a swatch knitted in a stash yarn to see the amount in grams and balls.</p>`
      }
      <p class="hint">${esc(label)} in the stash:</p>
      ${
        fits.length
          ? `<ul class="calc-stash" data-el="yarn-stash">${fits
              .map(
                (f) => `<li class="${f.enough ? "enough" : "short"}"><span>${esc(name(f.yarn))}</span><b>${grouped(Math.round(f.metres))} m</b><em>${
                  f.enough ? "enough" : f.ballsShort !== null ? `${balls(f.ballsShort)} short` : `${grouped(f.metresShort)} m short`
                }</em></li>`,
              )
              .join("")}</ul>`
          : `<p class="hint" data-el="yarn-stash">No ${esc(label.toLowerCase())} yarn in the stash.</p>`
      }`;
  }

  private resultHead(title: string): string {
    return `<h2>${esc(title)}</h2>`;
  }

  private actions(): string {
    // The project it was opened for is offered, and chosen, whatever its state.
    const live = this.projects.filter((p) => isLive(p.status) || p.id === kept.forProject?.id);
    return `
      <div class="calc-actions">
        <button class="ghost" data-act="copy">Copy</button>
        <select data-k="saveTo" aria-label="Project to save to">
          <option value="">${this.plan?.steps ? "Save to a project's board, as a checklist…" : "Save to a project's board…"}</option>
          ${live.map((p) => `<option value="${esc(p.id)}" ${p.id === kept.forProject?.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
          <option value="${NEW_PROJECT}">A new project…</option>
        </select>
        <button class="ghost" data-act="save">Save</button>
        <span class="hint" data-el="saved"></span>
      </div>`;
  }

  // ---------- events ----------

  private async onClick(e: MouseEvent): Promise<void> {
    const pick = closestEl(e.target, "[data-calc]");
    if (pick) return this.show(pick.dataset.calc as Calc);
    const act = closestEl(e.target, "button[data-act]")?.dataset.act;
    if (act === "back-to-project" && kept.forProject) {
      const id = kept.forProject.id;
      kept.forProject = null;
      this.root.dispatchEvent(new CustomEvent("open-project-page", { bubbles: true, detail: id }));
      return;
    }
    if (act === "copy" && this.plan) {
      try {
        await navigator.clipboard.writeText(this.plan.text);
        this.mark("Copied.");
      } catch {
        await say("The text could not be copied.", "Copy");
      }
    }
    if (act === "save" && this.plan) await this.saveToBoard();
    if (act === "fit-chart") await this.fitChart();
    if (act === "save-measurements") await this.saveMeasurements();
    if (act === "new-yoke-chart") await this.newYokeChart();
    if (act === "held-add") {
      kept.values.heldYarns = String(Math.min(HELD_MAX_YARNS, this.heldYarnCount() + 1));
      this.show("held");
      this.main.querySelector<HTMLInputElement>(`[data-k="held${this.heldYarnCount() - 1}"]`)?.focus();
    }
    if (act === "held-remove") {
      // The yarns after it move up into its place.
      const row = Number(closestEl(e.target, "button[data-act]")?.dataset.row);
      const count = this.heldYarnCount();
      for (let i = row; i < count - 1; i++) {
        kept.values[`held${i}`] = kept.values[`held${i + 1}`] ?? "";
        kept.values[`heldStash${i}`] = kept.values[`heldStash${i + 1}`] ?? "";
      }
      delete kept.values[`held${count - 1}`];
      delete kept.values[`heldStash${count - 1}`];
      kept.values.heldYarns = String(count - 1);
      this.show("held");
    }
    if (act === "hat-crown") {
      kept.values.hatCrown = closestEl(e.target, "button[data-act]")?.dataset.crown ?? "";
      this.calculate();
      this.main.querySelector<HTMLElement>(`[data-act="hat-crown"][data-crown="${kept.values.hatCrown}"]`)?.focus();
    }
    if (act === "hat-sts") {
      kept.values.hatSts = closestEl(e.target, "button[data-act]")?.dataset.sts ?? "";
      this.calculate();
    }
    if (act === "open-yoke-chart" && kept.values.chart) {
      chartFrom = "yoke";
      this.root.dispatchEvent(new CustomEvent("open-chart", { bubbles: true, detail: kept.values.chart }));
    }
  }

  private mark(text: string): void {
    const el = this.main.querySelector<HTMLElement>('[data-el="saved"]');
    if (el) el.textContent = text;
  }

  /**
   * Puts the result on a project's board, below what is there: a garment's or
   * socks' steps as a checklist, to tick as they are knitted; anything else
   * as a text.
   */
  /** What was worked out on a project's board, below what is there: a checklist when it has steps. */
  private async addToBoard(projectId: string, plan: NonNullable<CalculatorsView["plan"]>): Promise<void> {
    const items = await api.listBoardItems(projectId).catch(() => []);
    const y = items.reduce((max, it) => Math.max(max, it.y + it.h), 0) + 40;
    if (plan.steps) {
      const list = stepList(plan.title, plan.intro ?? "", plan.steps);
      await api.addBoardItem(projectId, { kind: "steps", x: 40, y, w: 480, h: 620, data: { ...list } });
    } else {
      await api.addBoardItem(projectId, { kind: "text", x: 40, y, w: 460, h: 560, data: { text: plan.text } });
    }
  }

  private async saveToBoard(): Promise<void> {
    const projectId = this.main.querySelector<HTMLSelectElement>('[data-k="saveTo"]')?.value;
    if (!projectId || !this.plan) return this.mark("Choose a project first.");
    if (projectId === NEW_PROJECT) {
      // The project dialog, named after what was worked out; once the
      // project is made, the plan goes on its board.
      const plan = this.plan;
      const preset: ProjectPreset = {
        name: plan.title,
        then: async (made) => {
          this.projects = [...this.projects, made];
          await this.addToBoard(made.id, plan);
          const select = this.main.querySelector<HTMLSelectElement>('[data-k="saveTo"]');
          if (select && !select.querySelector(`option[value="${CSS.escape(made.id)}"]`)) {
            select.querySelector(`option[value="${NEW_PROJECT}"]`)?.insertAdjacentHTML("beforebegin", `<option value="${esc(made.id)}">${esc(made.name)}</option>`);
          }
          if (select) select.value = made.id;
          this.mark(`Saved to ${made.name}'s board.`);
        },
      };
      this.root.dispatchEvent(new CustomEvent("add-project", { bubbles: true, detail: preset }));
      return;
    }
    try {
      await this.addToBoard(projectId, this.plan);
      this.mark(`Saved to ${this.projects.find((p) => p.id === projectId)?.name ?? "the project"}'s board.`);
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Save");
    }
  }

  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement;
    const key = el.dataset.k;
    if (!key || key === "saveTo" || el.type === "checkbox") return;
    kept.values[key] = el.value;
    // Typing a held yarn's metres is no longer the stash yarn's.
    const heldRow = /^held(\d+)$/.exec(key);
    if (heldRow) {
      const pick = this.main.querySelector<HTMLSelectElement>(`[data-k="heldStash${heldRow[1]}"]`);
      const yarn = this.yarns.find((y) => y.id === pick?.value);
      if (pick && yarn && String(metresPer100(yarn)) !== el.value.trim()) {
        pick.value = "";
        kept.values[`heldStash${heldRow[1]}`] = "";
      }
    }
    // Typing a gauge is no longer the swatch's.
    if (key === "sts" || key === "rows") {
      const pick = this.main.querySelector<HTMLSelectElement>('[data-k="swatch"]');
      const swatch = this.swatches.find((s) => s.id === pick?.value);
      if (pick && swatch && showGauge(gaugeOf(swatch)[key], this.unit) !== el.value) {
        pick.value = "";
        kept.values.swatch = "";
      }
    }
    // The body ease is the fit's until it is typed.
    if (key === "bodyEase") {
      const fit = this.main.querySelector<HTMLSelectElement>('[data-k="fit"]');
      const match = FITS.find((f) => showLength(f.ease, this.unit) === el.value.trim() || (f.ease === 0 && el.value.trim() === "0"));
      if (fit && match) fit.value = match.key;
    }
    this.calculate();
  }

  private onChange(e: Event): void {
    const el = e.target as HTMLSelectElement;
    const key = el.dataset.k;
    if (!key || key === "saveTo") return;
    // One yarn held more than once, or different yarns: the form changes with it.
    if (key === "heldSame") {
      kept.values.heldSame = (el as unknown as HTMLInputElement).checked ? "1" : "";
      return this.show("held");
    }
    kept.values[key] = el.value;
    if (key === "swatch") {
      const swatch = this.swatches.find((s) => s.id === el.value);
      if (swatch) this.setField("sts", showGauge(gaugeOf(swatch).sts, this.unit)).setField("rows", showGauge(gaugeOf(swatch).rows, this.unit));
    }
    if (key === "person") {
      const person = this.people.find((p) => p.id === el.value);
      for (const f of this.personFields()) {
        if (!person || !f.from) continue;
        const v = latestValue(person, f.from);
        // A round yoke reaches a little higher than the armhole: it covers the shoulders.
        const extra = kept.calc === "yoke" && f.key === "yokeDepth" ? YOKE_OVER_ARMHOLE : 0;
        // One they were never measured for is theirs to type, not the last person's.
        this.setField(f.key, v ? showLength(v.cm + extra, this.unit) : "");
      }
      const note = this.main.querySelector<HTMLElement>('[data-el="person-note"]');
      if (note) note.textContent = this.personNote();
    }
    if (key === "fit") {
      const fit = FITS.find((f) => f.key === el.value);
      if (fit) this.setField("bodyEase", fit.ease ? showLength(fit.ease, this.unit) : "0");
    }
    if (key === "round" || key === "countsAre") kept.values[key] = el.value;
    // A yarn from the stash fills in its metres per 100 g.
    const stashRow = /^heldStash(\d+)$/.exec(key);
    if (stashRow) {
      const yarn = this.yarns.find((y) => y.id === el.value);
      if (yarn) this.setField(`held${stashRow[1]}`, String(metresPer100(yarn)));
    }
    // A chart sets the counts in place of a repeat typed in.
    if (key === "chart") {
      const field = this.main.querySelector<HTMLElement>('[data-el="repeat-field"]');
      if (field) field.hidden = !!el.value;
    }
    // Another way, or another heel: the heels on offer and the hint are the way's.
    if (key === "sockDir") {
      const heel = kept.values.sockHeel as HeelKey;
      const ways = HEELS.find((h) => h.key === heel)?.ways ?? [];
      if (!ways.includes(el.value as SockDirection)) kept.values.sockHeel = HEEL_OTHER_WAY[heel] ?? "";
      return this.show("socks");
    }
    if (key === "hatStitch") {
      kept.values.hatSts = "";
      return this.show("hat");
    }
    if (key === "hatDec") {
      const hint = this.main.querySelector<HTMLElement>('[data-el="dec-hint"]');
      if (hint) hint.textContent = `${DECREASES.find((d) => d.key === el.value)?.hint ?? ""}. Used by a crown in sections.`;
    }
    if (key === "sockHeel") {
      const hint = this.main.querySelector<HTMLElement>('[data-el="heel-hint"]');
      if (hint) hint.textContent = HEELS.find((h) => h.key === el.value)?.hint ?? "";
    }
    if (key === "direction") {
      const hint = this.main.querySelector<HTMLElement>(".calc-inputs h2 .hint");
      if (hint) hint.textContent = workedHint(el.value);
      const extra = this.main.querySelector<HTMLElement>('[data-el="cardigan"]');
      if (extra) extra.hidden = el.value !== "flat";
    }
    this.calculate();
  }

  /**
   * Under For: whose measurements filled the form, from when, and which they
   * have not been measured for yet.
   */
  private personNote(): string {
    const person = this.people.find((p) => p.id === kept.values.person);
    if (!person) return this.people.length ? "Pick a person from People to fill in their measurements." : "People added in the People tab can fill in measurements here.";
    const from = this.personFields().filter((f) => f.from);
    const had = from.filter((f) => latestValue(person, f.from!));
    const lacking = from.filter((f) => !latestValue(person, f.from!));
    const newest = Math.max(0, ...had.map((f) => latestValue(person, f.from!)!.at));
    const name = (f: (typeof from)[number]) => (kept.calc === "yoke" && f.key === "yokeDepth" ? "armhole depth" : f.label.toLowerCase());
    const parts = [
      had.length ? `From ${person.name}'s measurements${newest ? ` of ${longDate(newest)}` : ""}: ${had.map(name).join(", ")}.` : `${person.name} has no measurements for this yet.`,
      lacking.length ? `Not measured yet: ${lacking.map(name).join(", ")}. Type ${lacking.length > 1 ? "them" : "it"} in, and Save to People keeps ${lacking.length > 1 ? "them" : "it"}.` : "",
    ];
    return parts.filter(Boolean).join(" ");
  }

  /**
   * The measurements typed, as People keeps them: in cm by their keys. The
   * round yoke's depth is the armhole's and the 2 cm it covers of the
   * shoulders, so the armhole's is that less 2. Body length is the
   * sweater's, not the person's, and stays here.
   */
  private measurementsTyped(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const f of this.personFields()) {
      if (!f.from) continue;
      let cm = this.num(f.key);
      if (kept.calc === "yoke" && f.key === "yokeDepth") cm -= YOKE_OVER_ARMHOLE;
      if (Number.isFinite(cm) && cm > 0) out[f.from] = Math.round(cm * 10) / 10;
    }
    return out;
  }

  /**
   * Keeps the measurements in People, dated today: the person chosen under
   * For, or one picked, or someone new. Only what differs from what they
   * have is kept; measured today already, that set takes them.
   */
  private async saveMeasurements(): Promise<void> {
    const typed = this.measurementsTyped();
    const keys = Object.keys(typed);
    if (!keys.length) return say(kept.calc === "socks" ? "Type the foot first: its round, and its length." : kept.calc === "hat" ? "Type the head first: round the forehead, just above the ears." : "Type a measurement or two first: the chest, the neck…", "Save to People");
    let person = this.people.find((p) => p.id === kept.values.person);
    if (!person) {
      const NEW = "+new";
      const pick = await askChoice("Whose measurements are they?", [{ value: NEW, label: "Someone new…" }, ...this.people.map((p) => ({ value: p.id, label: p.name, group: "People" }))], { title: "Save to People", okLabel: "Next" });
      if (!pick) return;
      if (pick === NEW) {
        const name = (await askText("Their name", { title: "Someone new", okLabel: "Add them", placeholder: "e.g. Anna" }))?.trim();
        if (!name) return;
        try {
          person = await api.addPerson({ name, notes: "", extra: [] });
        } catch (err) {
          return say(err instanceof Error ? err.message : String(err), "Save to People");
        }
        this.people = [...this.people, person].sort((a, b) => a.name.localeCompare(b.name));
      } else {
        person = this.people.find((p) => p.id === pick);
      }
    }
    if (!person) return;
    const label = (k: string) => (MEASUREMENTS.find((m) => m.key === k)?.label ?? k).toLowerCase();
    // Alike as shown is alike: a measurement kept in inches comes back a hair off in cm.
    const shown = (cm: number | undefined) => showLength(cm, this.unit);
    const changed = keys.filter((k) => shown(latestValue(person!, k)?.cm) !== shown(typed[k]));
    if (!changed.length) {
      this.markPeople(`${person.name}'s measurements already say this.`);
      return this.choosePerson(person);
    }
    const said = changed.map((k) => {
      const was = latestValue(person!, k);
      return `${label(k)} ${this.len(typed[k])}${was ? ` (was ${this.len(was.cm)})` : ""}`;
    });
    // Someone just added is asked nothing more: it is what they are for.
    if (person.sets.some((x) => Object.keys(x.values).length) || person.sets.length > 1) {
      const ok = await askYesNo(`Save to ${person.name}'s measurements, dated today: ${said.join(", ")}?`, { title: "Save to People", okLabel: "Save" });
      if (!ok) return;
    }
    const values = Object.fromEntries(changed.map((k) => [k, typed[k]]));
    const today = person.sets.find((x) => new Date(x.measuredAt).toDateString() === new Date().toDateString());
    try {
      const saved = today
        ? await api.updateMeasurementSet(today.id, { measuredAt: today.measuredAt, shoeSize: today.shoeSize, values: { ...today.values, ...values } })
        : await api.addMeasurementSet(person.id, { measuredAt: Date.now(), shoeSize: "", values });
      this.people = this.people.map((p) => (p.id === saved.id ? saved : p));
      this.markPeople(`Saved to ${saved.name}'s measurements.`);
      this.choosePerson(saved);
    } catch (err) {
      await say(err instanceof Error ? err.message : String(err), "Save to People");
    }
  }

  /** The fields a person's measurements fill, in the calculator shown. */
  private personFields(): { key: string; label: string; from?: string }[] {
    return kept.calc === "socks" ? SOCK_FIELDS : kept.calc === "hat" ? HAT_FIELDS : RAGLAN_FIELDS;
  }

  /** Makes them the one the form is for, in the list, without filling anything over what is typed. */
  private choosePerson(person: Person): void {
    kept.values.person = person.id;
    const select = this.main.querySelector<HTMLSelectElement>('[data-k="person"]');
    if (select) {
      if (![...select.options].some((o) => o.value === person.id)) select.add(new Option(person.name, person.id));
      select.value = person.id;
    }
    const note = this.main.querySelector<HTMLElement>('[data-el="person-note"]');
    if (note) note.textContent = this.personNote();
  }

  private markPeople(text: string): void {
    const el = this.main.querySelector<HTMLElement>('[data-el="people-saved"]');
    if (el) el.textContent = text;
  }

  /** Fills a field, and remembers it, as if typed. */
  private setField(key: string, value: string): this {
    const el = this.main.querySelector<HTMLInputElement>(`[data-k="${key}"]`);
    if (el) el.value = value;
    kept.values[key] = value;
    return this;
  }
}

/** How the raglan is worked, under its heading. */
function workedHint(direction: string | undefined): string {
  return direction === "up" ? "bottom-up, in the round" : direction === "flat" ? "a cardigan, worked flat from the neck" : "top-down, in the round";
}

/** A cardigan's increase rows: on every row where the yoke is shallow, then on right-side rows. */
function scheduleFlat(r: RaglanResult): string {
  return [r.everyRound ? `every row ×${r.everyRound}` : "", r.everyOther ? `every right-side row ×${r.everyOther}` : ""].filter(Boolean).join(", then ");
}

/** The bottom-up order: every other round first, by the underarm, every round last, by the neck. */
function scheduleUp(r: RaglanResult): string {
  return [r.everyOther ? `every other round ×${r.everyOther}` : "", r.everyRound ? `every round ×${r.everyRound}` : ""].filter(Boolean).join(", then ");
}

/** "every other round 28 times", or "every round 4 times, then every other round 20 times". */
function schedule(r: RaglanResult): string {
  return [r.everyRound ? `every round ×${r.everyRound}` : "", r.everyOther ? `every other round ×${r.everyOther}` : ""].filter(Boolean).join(", then ");
}

/**
 * A crown drawn from above: the rib's knit columns running in to the top; a
 * crown in sections with its decrease lines -- swirled for a single decrease
 * (right for k2tog, left for ssk), doubled for paired ones, bold for a
 * centred one; or gathers drawn in round a small hole.
 */
function crownPicture(c: Crown, input: Pick<HatInput, "knits" | "purls" | "decrease">): string {
  const R = 44;
  const at = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(1)} ${(-r * Math.cos(a)).toFixed(1)}`;
  const parts: string[] = [`<circle class="crown-disc" r="${R}" />`];
  const turn = Math.PI * 2;
  if (c.kind === "rib") {
    const share = input.knits / (input.knits + input.purls);
    for (let i = 0; i < c.sections; i++) {
      const a0 = (turn * i) / c.sections;
      const a1 = a0 + (turn / c.sections) * share;
      parts.push(`<path class="crown-knit" d="M0 0 L${at(R, a0)} A${R} ${R} 0 0 1 ${at(R, a1)} Z" />`);
    }
  } else if (c.kind === "wedge") {
    for (let i = 0; i < c.sections; i++) {
      const a = (turn * i) / c.sections;
      if (input.decrease === "paired") {
        parts.push(`<path class="crown-line" d="M${at(R, a - 0.06)} L0 0 M${at(R, a + 0.06)} L0 0" />`);
      } else if (input.decrease === "cdd") {
        parts.push(`<path class="crown-line crown-bold" d="M${at(R, a)} L0 0" />`);
      } else {
        const lean = input.decrease === "ssk" ? -0.7 : 0.7;
        parts.push(`<path class="crown-line" d="M${at(R, a)} Q${at(R * 0.5, a + lean)} 0 0" />`);
      }
    }
  } else {
    const folds = 24;
    for (let i = 0; i < folds; i++) parts.push(`<path class="crown-line crown-thin" d="M${at(7, (turn * i) / folds)} L${at(26, (turn * i) / folds)}" />`);
    parts.push(`<circle class="crown-hole" r="7" />`);
  }
  return `<svg class="crown-picture" viewBox="-50 -50 100 100" width="84" height="84" aria-hidden="true">${parts.join("")}</svg>`;
}

function table(rows: (string | number)[][], head?: string[]): string {
  return `<table class="calc-table">
    ${head ? `<thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>` : ""}
    <tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i === 0 && !head ? `<th>${esc(String(c))}</th>` : `<td>${esc(String(c))}</td>`)).join("")}</tr>`).join("")}</tbody>
  </table>`;
}

function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A garment measurement's drawing, and how it is taken. */
function howToMeasure(figure: string): string {
  return `${measureFigure(figure, 150)}<p class="hint">${esc(figureCaption(figure))}</p>`;
}

import type { Counter, Decreases } from "../api";
import { askWith } from "../dialogs";
import { decreasePlan, NO_DECREASES } from "./decreases";

/** What a counter is set up with, from its form. */
export interface CounterSetup {
  name: string;
  target: number;
  excludedFromTotal: boolean;
  decreases: Decreases;
}

/**
 * The form for a counter: its name, its rows, and its decreases -- every so
 * many rows, from the next row or after one chosen, so many times or to the
 * last row -- with the rows they fall on said as they are typed. `at` opens
 * it on the decreases, from the counter's menu.
 */
export function askCounter(editing: Counter | null, at: "name" | "decreases" = "name"): Promise<CounterSetup | null> {
  const body = document.createElement("div");
  body.className = "counter-form";
  // No text of the user's in here: what is typed goes in as values.
  body.innerHTML = `
    <div class="counter-form-row counter-form-name">
      <label class="dialog-field"><span class="dialog-label">Name</span><input class="dialog-input" data-f="name" placeholder="Front, Sleeve, Lace repeat…" /></label>
      <label class="dialog-field"><span class="dialog-label">Rows</span><input class="dialog-input" data-f="rows" type="number" min="0" placeholder="No limit" /></label>
    </div>
    <label class="dialog-field dialog-checkfield"><input class="dialog-check" type="checkbox" data-f="on" /><span><span class="dialog-label">Decreases</span></span></label>
    <div class="counter-form-dec" data-el="dec">
      <div class="counter-form-row">
        <label class="dialog-field"><span class="dialog-label">Every … rows</span><input class="dialog-input" data-f="every" type="number" min="1" /></label>
        <label class="dialog-field"><span class="dialog-label">How many times</span><input class="dialog-input" data-f="times" type="number" min="1" placeholder="To the last row" /></label>
      </div>
      <div class="counter-form-start" role="radiogroup" aria-label="Start">
        <label><input type="radio" name="dec-start" data-f="now" /><span data-el="now"></span></label>
        <label><input type="radio" name="dec-start" data-f="later" /><span>Start after row</span><input class="dialog-input" data-f="after" type="number" min="0" aria-label="Start after row" /></label>
      </div>
      <p class="counter-form-plan" data-el="plan" role="status"></p>
    </div>
    <label class="dialog-field dialog-checkfield"><input class="dialog-check" type="checkbox" data-f="own" /><span><span class="dialog-label">Own buttons leave the project total alone</span><span class="dialog-hint">For setup rows and other counts outside the pattern's rows. Counting rows normally still changes the total.</span></span></label>`;
  const f = (name: string) => body.querySelector<HTMLInputElement>(`[data-f="${name}"]`)!;
  const el = (name: string) => body.querySelector<HTMLElement>(`[data-el="${name}"]`)!;
  const whole = (name: string) => Math.max(0, Number.parseInt(f(name).value, 10) || 0);

  const current = editing?.current ?? 0;
  const had = editing && editing.decreases.every > 0 ? editing.decreases : null;
  f("name").value = editing?.name ?? "";
  f("rows").value = editing?.target ? String(editing.target) : "";
  f("own").checked = !!editing?.excludedFromTotal;
  f("on").checked = !!had || at === "decreases";
  f("every").value = had ? String(had.every) : "";
  f("times").value = had?.times ? String(had.times) : "";
  f("after").value = String(had?.after ?? current);
  f(had ? "later" : "now").checked = true;
  el("now").textContent = `Start now, on row ${current + 1}`;

  const decreases = (): Decreases => (f("on").checked ? { every: whole("every"), after: f("now").checked ? current : whole("after"), times: whole("times") } : NO_DECREASES);
  const paint = () => {
    el("dec").hidden = !f("on").checked;
    const d = decreases();
    el("plan").textContent = d.every ? decreasePlan(d, whole("rows")) : "";
  };
  body.addEventListener("input", (e) => {
    // A row typed is a row chosen.
    if (e.target === f("after")) f("later").checked = true;
    paint();
  });
  f("on").addEventListener("change", () => {
    if (f("on").checked) f("every").focus();
  });
  paint();

  return askWith<CounterSetup>(
    body,
    () => {
      const d = decreases();
      if (f("on").checked && !d.every) {
        f("every").focus();
        return { problem: "Every how many rows? 1 is every row, 2 every other row." };
      }
      return { answer: { name: f("name").value.trim() || "Counter", target: whole("rows"), excludedFromTotal: f("own").checked, decreases: d } };
    },
    { title: editing ? "Edit counter" : "Add a counter", okLabel: editing ? "Save" : "Add" },
    at === "decreases" ? f("every") : f("name"),
  );
}

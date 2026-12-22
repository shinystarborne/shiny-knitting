/**
 * A counter's decreases: one every so many rows, after a row, so many times
 * (or to the counter's last row). Everything is worked out from the row the
 * counter is on -- which are done, which is next -- so nothing is ticked by
 * hand, and a row counted back takes its decrease back with it. No DOM here,
 * so the harness checks it directly.
 */
import type { Counter, Decreases } from "../api";

export const NO_DECREASES: Decreases = { every: 0, after: 0, times: 0 };

export interface DecreaseState {
  /** How many are knitted. */
  done: number;
  /** How many there are in all; null when they go on with no end. */
  total: number | null;
  /** The row of the next one; null when all are done. */
  next: number | null;
  /** The row about to be knitted is a decrease row. */
  due: boolean;
}

/** How many decreases there are up to and including a row, whatever their number. */
const upTo = (d: Decreases, row: number): number => (row > d.after ? Math.floor((row - d.after - 1) / d.every) + 1 : 0);

/** How many there are in all: as many as said, and no further than the counter's last row; null without an end. */
export function decreaseTotal(d: Decreases, target: number): number | null {
  const fit = target > 0 ? upTo(d, target) : null;
  if (d.times <= 0) return fit;
  return fit === null ? d.times : Math.min(d.times, fit);
}

/** The row of the nth decrease, from 0. */
export const decreaseRow = (d: Decreases, n: number): number => d.after + 1 + n * d.every;

/** Where a counter is in its decreases; null when it has none. */
export function decreaseState(c: Pick<Counter, "decreases" | "current" | "target">): DecreaseState | null {
  const d = c.decreases;
  if (!d || d.every <= 0) return null;
  const total = decreaseTotal(d, c.target);
  const done = Math.min(upTo(d, c.current), total ?? Infinity);
  const next = total === null || done < total ? decreaseRow(d, done) : null;
  return { done, total, next, due: next === c.current + 1 };
}

/** A counter that is on, with a decrease in the row about to be knitted. */
export const isDue = (c: Counter): boolean => c.enabled && !!decreaseState(c)?.due;

/**
 * Whether a count reached a decrease row: a counter that moved has one next.
 * This is when the decrease sound plays, once however many reach theirs.
 */
export function reachedDecrease(before: Counter[], after: Counter[]): boolean {
  return after.some((c) => (before.find((b) => b.id === c.id)?.current ?? c.current) < c.current && !!decreaseState(c)?.due);
}

/** The line under a counter: "Row 10: decrease · 1 of 8", "Next decrease: row 16 · 1 of 8 done". */
export function decreaseText(s: DecreaseState): string {
  const of = s.total === null ? "" : ` of ${s.total}`;
  if (s.next === null) return s.total ? `Decreases done: ${s.done}` : "No decreases before the last row";
  if (s.due) return `Row ${s.next}: decrease · ${s.done + 1}${of}`;
  return `Next decrease: row ${s.next} · ${s.done}${of} done`;
}

/** What a plan comes to, for its form: "Rows 10, 16, 22, 28 … 52 (8 decreases)". */
export function decreasePlan(d: Decreases, target: number): string {
  const total = decreaseTotal(d, target);
  if (total === 0) return `No decreases before the last row, ${target}`;
  const shown = Math.min(total ?? 5, total !== null && total <= 6 ? total : 4);
  const rows = Array.from({ length: shown }, (_, n) => decreaseRow(d, n)).join(", ");
  if (total === null) return `Rows ${rows} and so on`;
  const all = total > shown ? `${rows} … ${decreaseRow(d, total - 1)}` : rows;
  const cut = d.times > total ? `; ${d.times - total} more would come after the last row, ${target}` : "";
  return `${total === 1 ? "Row" : "Rows"} ${all} (${total} decrease${total === 1 ? "" : "s"}${cut})`;
}

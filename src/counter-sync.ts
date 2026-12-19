/**
 * Counts made in one window, told to the others: the picture-in-picture
 * counter and the project's page count the same rows, and each shows what
 * the other counted.
 *
 * A BroadcastChannel, which every window of the app has (they are one site),
 * so nothing goes through the backend and no window needs a permission for
 * it. Each sender says who it is, so it can ignore its own news; listeners
 * each have a channel of their own, so two in one window hear each other.
 */

const CHANNEL = "shiny-counter";

export interface CountNews {
  patternId: string;
  /** "" for the pattern's own counter. */
  projectId: string;
  /** Rows counted on the total, to step a line by; 0 for any other change. */
  rows: number;
  /** A count on one counter alone, by its own key: knitting for the timer, but no line moves. */
  nudge?: number;
  /** "pip" from the picture-in-picture counter, "page" from a project's page. */
  from: "pip" | "page";
  /** The counter that sent it, so it does not answer itself. */
  sender: string;
}

let sender: BroadcastChannel | null = null;

function channel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  sender ??= new BroadcastChannel(CHANNEL);
  return sender;
}

/** A name for one counter, as the sender of its news. */
export function newSender(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Tells the other counters of a change. */
export function announce(news: CountNews): void {
  channel()?.postMessage(news);
}

/** Listens for changes from other counters; returns the way to stop. */
export function onCountNews(me: string, act: (news: CountNews) => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const listener = new BroadcastChannel(CHANNEL);
  listener.onmessage = (e: MessageEvent<CountNews>) => {
    const news = e.data;
    if (!news || news.sender === me || typeof news.patternId !== "string") return;
    act(news);
  };
  return () => listener.close();
}

/** Whether news is about this pattern's (and project's) counter. */
export function isAbout(news: CountNews, patternId: string, projectId: string | null): boolean {
  return news.patternId === patternId && news.projectId === (projectId ?? "");
}

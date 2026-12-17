// Per-request usage collection for the server (never imported by the browser
// demo: it needs node:async_hooks). Every Claude call made while a scope is
// active — the voice, the director, the reviewer, the ledger — is added to
// that scope's by-seat record, without any change to the callers.
import { AsyncLocalStorage } from "node:async_hooks";
import { setUsageListener } from "./providers.js";
import { recordUsage, seatOfTag } from "./usage.js";

const scope = new AsyncLocalStorage();

setUsageListener(({ tag, model, usage }) => {
  const bySeat = scope.getStore();
  if (bySeat) recordUsage(bySeat, seatOfTag(tag), model, usage);
});

/** Run fn with a fresh by-seat usage record; read it with currentUsage(). */
export function runWithUsage(fn) {
  return scope.run({}, fn);
}

/** The by-seat usage recorded so far in this scope (null outside one). */
export function currentUsage() {
  return scope.getStore() || null;
}

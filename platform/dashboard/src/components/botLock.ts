import { useSyncExternalStore } from 'react';

/**
 * Which bots have a start, stop or restart request in flight. Shared by every BotActions on the page, so the
 * Bots table and a header or Needs-attention fix for the same bot lock each other, as the prototype's per-bot pending does.
 */
const busy = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while a request for this bot is in flight. Reads the store directly, so it is current inside an event handler. */
export function isBotBusy(botId: string): boolean {
  return busy.has(botId);
}

/** Marks a bot busy until the returned function is called. Calling that function more than once is harmless. */
export function beginBotRequest(botId: string): () => void {
  busy.add(botId);
  notify();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    busy.delete(botId);
    notify();
  };
}

/** Re-renders the caller when the busy state of this bot changes. */
export function useBotBusy(botId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => busy.has(botId),
    () => false,
  );
}

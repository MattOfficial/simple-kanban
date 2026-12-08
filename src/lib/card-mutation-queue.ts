interface CardQueueEntry {
  tail: Promise<void>;
  pendingCount: number;
}

const cardQueues = new Map<string, CardQueueEntry>();

/**
 * Serializes mutations for a single card so rapid consecutive clicks (e.g. assigning
 * a teammate then immediately toggling a checklist item) execute in order without
 * racing on the database or losing intermediate writes.
 */
export function enqueueCardMutation<T>(
  cardId: string,
  task: () => Promise<T>,
  onPendingChange?: (pendingCount: number) => void
): Promise<T> {
  const entry: CardQueueEntry = cardQueues.get(cardId) ?? {
    tail: Promise.resolve(),
    pendingCount: 0,
  };
  cardQueues.set(cardId, entry);

  entry.pendingCount += 1;
  onPendingChange?.(entry.pendingCount);

  const run = entry.tail.then(task);
  const settled = run
    .then(
      () => undefined,
      () => undefined
    )
    .finally(() => {
      entry.pendingCount = Math.max(0, entry.pendingCount - 1);
      onPendingChange?.(entry.pendingCount);
      if (entry.pendingCount === 0 && entry.tail === settled) {
        cardQueues.delete(cardId);
      }
    });

  entry.tail = settled;
  return run;
}

/**
 * Resolves once all currently queued mutations for `cardId` have finished.
 */
export async function waitForCardQueueIdle(cardId: string): Promise<void> {
  while (cardQueues.has(cardId)) {
    const entry = cardQueues.get(cardId);
    if (!entry) break;
    await entry.tail;
    if (cardQueues.get(cardId)?.pendingCount === 0) break;
  }
}

export function getCardQueuePendingCount(cardId: string): number {
  return cardQueues.get(cardId)?.pendingCount ?? 0;
}

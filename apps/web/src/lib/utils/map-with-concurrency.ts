/**
 * Runs `worker` over every item with at most `limit` calls in flight.
 *
 * Settled semantics, like `Promise.allSettled`: one rejection never aborts the
 * rest, and results keep the input order so a caller can pair them back up.
 * The work is bounded, so a slow dependency saturates `limit` slots instead of
 * the whole batch.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  const width = Math.min(Math.max(1, Math.floor(limit)), items.length);
  let cursor = 0;

  const run = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;

      const item = items[index];

      if (item === undefined) {
        continue;
      }

      try {
        results[index] = {
          status: "fulfilled",
          value: await worker(item, index),
        };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  };

  await Promise.all(Array.from({ length: width }, run));

  return results;
}

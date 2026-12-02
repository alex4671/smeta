/**
 * Run `worker` for every item with at most `limit` calls in flight, and keep
 * the results in input order.
 *
 * The billing loops use this instead of `Promise.all(items.map(...))` because
 * their callees are rate-limited services: the mailer and the payment
 * provider. The limit is the budget the service can take, not the batch size,
 * so a batch of 25 rows never becomes 25 simultaneous requests.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;

  // One worker per slot. `next` is advanced before the await, so two workers
  // can never take the same item.
  const run = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index]);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => run()),
  );

  return results;
}

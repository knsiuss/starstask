/**
 * The request side of a deferred (undoable) delete.
 *
 * A delete is confirmed with an "Undo" toast before the request leaves, so the
 * UI must not claim the record is gone until the server answered. Isolating the
 * send keeps that answer checkable instead of a `console.error` that only the
 * developer console would ever see.
 */
export type DeferredDeleteResult =
  { outcome: "deleted" } | { outcome: "failed"; status: number | null };

export async function sendDeferredDelete(
  url: string,
  request: typeof fetch = fetch,
): Promise<DeferredDeleteResult> {
  try {
    const response = await request(url, {
      method: "DELETE",
      // Lets a pagehide flush finish even if the tab closes immediately.
      keepalive: true,
    });

    return response.ok
      ? { outcome: "deleted" }
      : { outcome: "failed", status: response.status };
  } catch {
    return { outcome: "failed", status: null };
  }
}

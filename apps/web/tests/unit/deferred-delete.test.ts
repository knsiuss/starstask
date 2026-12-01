import { describe, expect, it, vi } from "vitest";

import { sendDeferredDelete } from "@/components/assignments/deferred-delete";

function jsonResponse(status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
  } as Response;
}

describe("sendDeferredDelete", () => {
  it("reports success only when the server accepted the delete", async () => {
    const request = vi.fn(async () => jsonResponse(204));

    await expect(
      sendDeferredDelete("/api/assignments/a1", request as typeof fetch),
    ).resolves.toEqual({ outcome: "deleted" });

    expect(request).toHaveBeenCalledWith("/api/assignments/a1", {
      method: "DELETE",
      keepalive: true,
    });
  });

  it("reports a refused delete instead of swallowing it", async () => {
    const request = vi.fn(async () => jsonResponse(500));

    await expect(
      sendDeferredDelete("/api/assignments/a1", request as typeof fetch),
    ).resolves.toEqual({ outcome: "failed", status: 500 });
  });

  it("reports a network failure with no status", async () => {
    const request = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    await expect(
      sendDeferredDelete("/api/assignments/a1", request as typeof fetch),
    ).resolves.toEqual({ outcome: "failed", status: null });
  });
});

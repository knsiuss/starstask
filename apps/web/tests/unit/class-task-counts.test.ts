import { describe, expect, it } from "vitest";

import {
  loadClassTaskCounts,
  totalTasksByClass,
  type ClassTaskCountRow,
  type ClassTaskCountSources,
} from "@/lib/db/class-task-counts";
import { DataAccessError } from "@/lib/db/assignments";

function row(
  classId: string,
  scopedTasks: number,
  publicTasks: number,
): ClassTaskCountRow {
  return {
    class_id: classId,
    scoped_tasks: scopedTasks,
    public_tasks: publicTasks,
  };
}

type CallLog = {
  fetchRows: number;
  countScoped: string[];
  countCatalog: string[];
};

function sources(
  overrides: Partial<ClassTaskCountSources> = {},
): ClassTaskCountSources & { calls: CallLog } {
  const calls: CallLog = { fetchRows: 0, countScoped: [], countCatalog: [] };

  return {
    calls,
    classIds: ["class-a", "class-b"],
    fetchRows: async () => {
      calls.fetchRows += 1;
      return { data: [], error: null };
    },
    countScoped: (classId) => {
      calls.countScoped.push(classId);
      return Promise.resolve({ count: 1, error: null });
    },
    countCatalog: (classId) => {
      calls.countCatalog.push(classId);
      return Promise.resolve({ count: 1, error: null });
    },
    ...overrides,
  };
}

describe("totalTasksByClass", () => {
  it("returns an empty map for an empty class list", () => {
    expect(totalTasksByClass([], [row("class-a", 3, 4)]).size).toBe(0);
  });

  it("maps all-zero classes to zero", () => {
    const result = totalTasksByClass(
      ["class-a", "class-b"],
      [row("class-a", 0, 0), row("class-b", 0, 0)],
    );

    expect([...result]).toEqual([
      ["class-a", 0],
      ["class-b", 0],
    ]);
  });

  it("adds the scoped and catalog counts per class", () => {
    const result = totalTasksByClass(
      ["class-a", "class-b"],
      [row("class-a", 12, 3), row("class-b", 0, 7)],
    );

    expect(result.get("class-a")).toBe(15);
    expect(result.get("class-b")).toBe(7);
  });

  it("treats a class the database did not report as empty", () => {
    const result = totalTasksByClass(
      ["class-a", "class-b"],
      [row("class-a", 5, 0)],
    );

    expect(result.get("class-a")).toBe(5);
    expect(result.get("class-b")).toBe(0);
  });

  it("ignores rows for classes outside the request", () => {
    const result = totalTasksByClass(["class-a"], [row("class-zzz", 9, 9)]);

    expect([...result]).toEqual([["class-a", 0]]);
  });
});

describe("loadClassTaskCounts", () => {
  it("returns an empty map without querying when there are no classes", async () => {
    const stub = sources({ classIds: [] });

    const result = await loadClassTaskCounts(stub);

    expect(result.size).toBe(0);
    expect(stub.calls.fetchRows).toBe(0);
    expect(stub.calls.countScoped).toEqual([]);
  });

  it("uses the grouped rows and skips the per-class counts", async () => {
    const stub = sources({
      fetchRows: async () => ({
        data: [row("class-a", 4, 2), row("class-b", 0, 0)],
        error: null,
      }),
    });

    const result = await loadClassTaskCounts(stub);

    expect(result.get("class-a")).toBe(6);
    expect(result.get("class-b")).toBe(0);
    expect(stub.calls.countScoped).toEqual([]);
    expect(stub.calls.countCatalog).toEqual([]);
  });

  it("drops rows that are not shaped like a count row", async () => {
    const stub = sources({
      fetchRows: async () => ({
        data: [row("class-a", 3, 1), { nope: true }, null, "class-b"],
        error: null,
      }),
    });

    const result = await loadClassTaskCounts(stub);

    expect(result.get("class-a")).toBe(4);
    expect(result.get("class-b")).toBe(0);
  });

  it("falls back to one scoped plus one catalog count per class on RPC error", async () => {
    const stub = sources({
      fetchRows: async () => ({ data: null, error: { code: "PGRST202" } }),
      countScoped: (classId) => {
        stub.calls.countScoped.push(classId);
        return Promise.resolve({ count: 3, error: null });
      },
      countCatalog: (classId) => {
        stub.calls.countCatalog.push(classId);
        return Promise.resolve({ count: 4, error: null });
      },
    });

    const result = await loadClassTaskCounts(stub);

    expect(result.get("class-a")).toBe(7);
    expect(result.get("class-b")).toBe(7);
    expect(stub.calls.countScoped).toEqual(["class-a", "class-b"]);
    expect(stub.calls.countCatalog).toEqual(["class-a", "class-b"]);
  });

  it("falls back when the RPC throws instead of resolving", async () => {
    const stub = sources({
      fetchRows: () => Promise.reject(new Error("network down")),
    });

    const result = await loadClassTaskCounts(stub);

    expect(result.get("class-a")).toBe(2);
    expect(result.get("class-b")).toBe(2);
  });

  it("surfaces a legacy count failure as a DataAccessError", async () => {
    const stub = sources({
      fetchRows: async () => ({ data: null, error: { code: "boom" } }),
      countScoped: (classId) =>
        Promise.resolve(
          classId === "class-b"
            ? { count: null, error: { code: "42501" } }
            : { count: 1, error: null },
        ),
    });

    await expect(loadClassTaskCounts(stub)).rejects.toBeInstanceOf(
      DataAccessError,
    );
    await expect(loadClassTaskCounts(stub)).rejects.toMatchObject({
      message: "Could not count class tasks",
      code: "42501",
    });
  });
});

import "server-only";

import { DataAccessError } from "@/lib/db/assignments";

/** One row of `get_class_task_counts` (20270212000000). */
export type ClassTaskCountRow = {
  class_id: string;
  scoped_tasks: number;
  public_tasks: number;
};

type HeadCountResult = {
  count: number | null;
  error: { code?: string } | null;
};

export type ClassTaskCountSources = {
  classIds: string[];
  /** Grouped read; an error or null data means the caller must fall back. */
  fetchRows: (
    classIds: string[],
  ) => Promise<{ data: unknown[] | null; error: unknown }>;
  /** Assignments owned by the class itself. */
  countScoped: (classId: string) => PromiseLike<HeadCountResult>;
  /** Public catalog tasks of the courses the class's subjects point at. */
  countCatalog: (classId: string) => PromiseLike<HeadCountResult>;
};

const COUNT_FAILED_MESSAGE = "Could not count class tasks";

function isCountRow(value: unknown): value is ClassTaskCountRow {
  return (
    typeof value === "object" &&
    value !== null &&
    "class_id" in value &&
    typeof value.class_id === "string"
  );
}

/**
 * Total published tasks per class, with a row of zeros for any class the
 * database did not report. A missing row is an empty class, not an error, so
 * the caller never has to branch on it.
 */
export function totalTasksByClass(
  classIds: string[],
  rows: readonly ClassTaskCountRow[],
): Map<string, number> {
  const rowsByClassId = new Map(
    rows.map((row) => [
      row.class_id,
      (row.scoped_tasks ?? 0) + (row.public_tasks ?? 0),
    ]),
  );

  return new Map(
    classIds.map((classId) => [classId, rowsByClassId.get(classId) ?? 0]),
  );
}

/**
 * Per-class task counts for the dashboard: one grouped roundtrip, with the
 * legacy two-head-counts-per-class shape kept as the resilience path when the
 * RPC is missing or fails. Legacy failures are still surfaced.
 */
export async function loadClassTaskCounts(
  sources: ClassTaskCountSources,
): Promise<Map<string, number>> {
  const { classIds } = sources;

  if (classIds.length === 0) {
    return new Map();
  }

  const grouped = await sources.fetchRows(classIds).catch(() => null);

  if (grouped && !grouped.error && grouped.data) {
    return totalTasksByClass(classIds, grouped.data.filter(isCountRow));
  }

  const legacyCounts = await Promise.all(
    classIds.map(async (classId) => {
      const scoped = await sources.countScoped(classId);

      if (scoped.error) {
        throw new DataAccessError(COUNT_FAILED_MESSAGE, scoped.error.code);
      }

      const catalog = await sources.countCatalog(classId);

      if (catalog.error) {
        throw new DataAccessError(COUNT_FAILED_MESSAGE, catalog.error.code);
      }

      return (scoped.count ?? 0) + (catalog.count ?? 0);
    }),
  );

  return new Map(
    classIds.map((classId, index) => [classId, legacyCounts[index] ?? 0]),
  );
}

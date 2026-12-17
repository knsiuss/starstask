import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../../supabase/migrations/", import.meta.url),
);

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort();
}

function versionOf(file: string): string {
  return file.split("_")[0] ?? "";
}

function readMigration(file: string): string {
  return readFileSync(`${MIGRATIONS_DIR}/${file}`, "utf8");
}

/** The file whose definition wins: the last one that redefines the object. */
function lastFileWith(needle: string): string | undefined {
  return migrationFiles()
    .filter((file) => readMigration(file).includes(needle))
    .at(-1);
}

/** The file that first introduces an object. */
function firstFileWith(needle: string): string | undefined {
  return migrationFiles().find((file) => readMigration(file).includes(needle));
}

/**
 * A migration that runs before the object it alters fails `db reset` on an
 * empty database — CI's "apply migrations to an empty database" step — while a
 * linked database never notices. These cases regressed exactly that way when
 * files were renamed to match a remote history.
 */
describe("database migration versions", () => {
  it("uses a unique version for every migration file", () => {
    const versions = migrationFiles().map(versionOf);

    expect(new Set(versions).size).toBe(versions.length);
  });

  it("names every file <14 digit version>_<snake_case>.sql", () => {
    const invalid = migrationFiles().filter(
      (file) => !/^\d{14}_[a-z0-9_]+\.sql$/.test(file),
    );

    expect(invalid).toEqual([]);
  });

  it("never ships two migration files with identical contents", () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];

    for (const file of migrationFiles()) {
      const body = readMigration(file).trim();
      const first = seen.get(body);

      if (first) {
        duplicates.push(`${file} duplicates ${first}`);
        continue;
      }

      seen.set(body, file);
    }

    expect(duplicates).toEqual([]);
  });

  it("creates beta_testers before it touches its RLS", () => {
    const create = firstFileWith(
      "CREATE TABLE IF NOT EXISTS public.beta_testers",
    );
    const lockdown = firstFileWith("ALTER TABLE public.beta_testers");

    expect(create).toBeDefined();
    expect(lockdown).toBeDefined();
    expect(lockdown ?? "").not.toBe("");
    expect(versionOf(lockdown!) > versionOf(create!)).toBe(true);
  });

  it("defines the lecturer course scope after the roles and columns it reads", () => {
    // The winning definition is the last redefinition, so that is the one that
    // must come after the roles function and the course_scope column it reads.
    const scope = lastFileWith("FUNCTION public.can_access_course_subject");
    const roles = firstFileWith("FUNCTION public.is_lecturer");
    const courseScopeColumn = firstFileWith(
      "ADD COLUMN IF NOT EXISTS course_scope",
    );

    expect(scope).toBeDefined();
    expect(roles).toBeDefined();
    expect(courseScopeColumn).toBeDefined();
    expect(versionOf(scope!) > versionOf(roles!)).toBe(true);
    expect(versionOf(scope!) > versionOf(courseScopeColumn!)).toBe(true);
  });
});

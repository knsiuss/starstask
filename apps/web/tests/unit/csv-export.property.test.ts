import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  CSV_BOM,
  escapeCsvCell,
  escapeCsvFormula,
  toCsv,
  withBom,
} from "@starstask/shared";

// Property tests for the CSV writer. The security-relevant invariant is that a
// student-supplied value can never reach a spreadsheet as a formula.

/** Characters a spreadsheet treats as the start of a formula. */
const FORMULA_TRIGGERS = ["=", "+", "-", "@", "\t", "\r"];

function needsFormulaGuard(value: string): boolean {
  const firstMeaningful = value.trimStart().charAt(0);

  return (
    FORMULA_TRIGGERS.includes(value.charAt(0)) ||
    FORMULA_TRIGGERS.includes(firstMeaningful)
  );
}

/** RFC 4180 reader used only to check what a spreadsheet would see. */
function parseCsv(input: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input.charAt(index);

    if (inQuotes) {
      if (char === '"' && input.charAt(index + 1) === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }

      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\r" && input.charAt(index + 1) === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      index += 1;
    } else {
      field += char;
    }
  }

  if (record.length > 0 || field.length > 0) {
    record.push(field);
    records.push(record);
  }

  return records;
}

const adversarialValueArb = fc.oneof(
  fc.string(),
  fc.string({ minLength: 200, maxLength: 400 }),
  fc.constantFrom(
    "",
    " ",
    "   ",
    "\t",
    "\r\n",
    "\u0000",
    '="1+1"',
    '=HYPERLINK("http://example.test")',
    "+62 812",
    "-1",
    "@SUM(A1:A9)",
    "\t=SUM(A1)",
    "  -5",
    'quote " inside',
    "comma, inside",
    "line\nbreak",
    "\u202Emirror",
    "🙂 emoji",
  ),
);

describe("csv export invariants", () => {
  // Formula injection: a cell that a spreadsheet would evaluate is a defect,
  // whatever the student typed into their profile.
  it("never serialises a cell that a spreadsheet reads as a formula", () => {
    fc.assert(
      fc.property(adversarialValueArb, (value) => {
        const records = parseCsv(toCsv(["value"], [[value]]));

        expect(records).toHaveLength(2);
        expect(records[1]).toHaveLength(1);

        const written = records[1]?.[0] ?? "";

        expect(FORMULA_TRIGGERS).not.toContain(written.charAt(0));
      }),
    );
  });

  // Structure: quoting, delimiters, and newlines survive the round trip, and
  // the only content the writer is allowed to add is the apostrophe guard.
  it("round-trips arbitrary text without losing or inventing characters", () => {
    fc.assert(
      fc.property(
        // A CSV record always has at least one cell: a zero-cell row is not
        // expressible in the format.
        fc.array(adversarialValueArb, { minLength: 1, maxLength: 6 }),
        (values) => {
          const csv = toCsv(["header"], [values]);
          const records = parseCsv(csv);

          expect(records).toHaveLength(2);
          expect(records[0]).toEqual(["header"]);
          expect(records[1]).toHaveLength(values.length);

          values.forEach((value, index) => {
            const written = records[1]?.[index];

            if (needsFormulaGuard(value)) {
              expect(written).toBe(`'${value}`);
            } else {
              expect(written).toBe(value);
            }
          });
        },
      ),
    );
  });

  it("keeps every row and column of a table separate", () => {
    const rowsArb = fc.array(
      fc.array(adversarialValueArb, { minLength: 2, maxLength: 2 }),
      { maxLength: 5 },
    );

    fc.assert(
      fc.property(rowsArb, (rows) => {
        const records = parseCsv(toCsv(["left", "right"], rows));

        expect(records).toHaveLength(rows.length + 1);

        for (const record of records) {
          expect(record).toHaveLength(2);
        }
      }),
    );
  });

  it("guards once and only once, so a re-export cannot double the prefix", () => {
    fc.assert(
      fc.property(adversarialValueArb, (value) => {
        const once = escapeCsvFormula(value);

        expect(escapeCsvFormula(once)).toBe(once);
        expect(once === value).toBe(!needsFormulaGuard(value));
      }),
    );
  });

  it("writes an empty cell for a missing value, never the word null", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");

    fc.assert(
      fc.property(adversarialValueArb, (value) => {
        expect(escapeCsvCell(value)).not.toMatch(/^(null|undefined),?$/);
      }),
    );
  });

  it("prefixes exactly one byte-order mark and nothing else", () => {
    fc.assert(
      fc.property(adversarialValueArb, (value) => {
        const prefixed = withBom(value);

        expect(prefixed.slice(0, CSV_BOM.length)).toBe(CSV_BOM);
        expect(prefixed.slice(CSV_BOM.length)).toBe(value);
      }),
    );
  });
});

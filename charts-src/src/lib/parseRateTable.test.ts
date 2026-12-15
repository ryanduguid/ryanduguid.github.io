import { describe, expect, it } from "vitest";
import { parseNumericCell, parsePeriodDate, parseRateTable } from "./parseRateTable";

function makeTable(rowsHtml: string): HTMLTableElement {
  const table = document.createElement("table");
  table.innerHTML = `<tbody>${rowsHtml}</tbody>`;
  return table;
}

describe("parseRateTable", () => {
  it("parses numeric cells including Nil, negatives, AUD, percent, and non-numeric", () => {
    expect(parseNumericCell("Nil")).toBe(0);
    expect(parseNumericCell("")).toBeNull();
    expect(parseNumericCell("$69,883")).toBe(69883);
    expect(parseNumericCell("($1,250)")).toBe(-1250);
    expect(parseNumericCell("−$2,000.00")).toBe(-2000);
    expect(parseNumericCell("11.51%")).toBe(11.51);
    expect(parseNumericCell("No rate")).toBeNull();
    expect(parseNumericCell("1".repeat(400))).toBeNull();
  });

  it("reads a column a row lacks as an empty cell", () => {
    const table = makeTable(`<tr><th>$0 to $18,200</th><td>Nil</td></tr>`);
    expect(parseRateTable(table, { mode: "brackets", unit: "percent", valueColumn: 2 })).toEqual([]);
    expect(
      parseRateTable(table, { mode: "time-series", unit: "percent", labelColumn: 2, valueColumn: 2 }).map((p) => [p.label, p.value])
    ).toEqual([]);
  });

  it("parses FY, single date, multi-year range, onwards, quarter, and fallback periods", () => {
    expect(parsePeriodDate("2026-27")?.shortLabel).toBe("2026-27");
    expect(parsePeriodDate("1 July 2025 onwards")?.shortLabel).toBe("2025+");
    expect(parsePeriodDate("1 July 2014 to 30 June 2021")?.shortLabel).toBe("2014-21");
    expect(parsePeriodDate("1 July 2023")?.shortLabel).toBe("2023-24");
    expect(parsePeriodDate("October to December 2026")?.shortLabel).toBe("Oct to Dec 2026");
    expect(parsePeriodDate("Unknown")).toBeNull();
    expect(parsePeriodDate("1 Foo 2026")).toBeNull();
    expect(parsePeriodDate("Foo to Bar 2026")).toBeNull();
    expect(parsePeriodDate("Oct to Dec 2026")?.date.getUTCMonth()).toBe(9);
    expect(parsePeriodDate("1 Sep 2026")?.date.getUTCMonth()).toBe(8);
    expect(parsePeriodDate("31 Feb 2026")).toBeNull();
    for (const cell of ["1 to 2", "$100 2", "12,34", "2026: 15%", "(-1)"]) expect(parseNumericCell(cell)).toBeNull();
    expect(parseNumericCell("–$1.25")).toBe(-1.25);
  });

  it("extracts sorted chronological time-series and skips malformed tables/rows", () => {
    const empty = document.createElement("table");
    expect(parseRateTable(empty, { mode: "time-series", unit: "percent" })).toEqual([]);

    const table = makeTable(`
      <tr><th>2026-27</th><td>8.77%</td></tr>
      <tr><th>Bad</th><td>N/A</td></tr>
      <tr><th>Unknown</th><td>12</td></tr>
      <tr><th>2024-25</th><td>8.77%</td></tr>
      <tr><th>2025-26</th><td>8.37%</td></tr>
    `);
    const points = parseRateTable(table, { mode: "time-series", unit: "percent" });
    expect(points.map((p) => p.label)).toEqual(["2024-25", "2025-26", "2026-27"]);
    expect(points.map((p) => p.value)).toEqual([8.77, 8.37, 8.77]);
  });

  it("extracts tax and HELP bracket step series cleanly", () => {
    const brackets = makeTable(`
      <tr><th>$0 to $18,200</th><td>Nil</td></tr>
      <tr><th>$18,201 to $45,000</th><td>15% of the excess over $18,200</td></tr>
      <tr><th>$190,001 and over</th><td>Rate % is 17c for each $1</td></tr>
      <tr><th>Invalid</th><td>Invalid cents only %</td></tr>
    `);
    const points = parseRateTable(brackets, { mode: "brackets", unit: "percent" });
    expect(points.map((p) => [p.label, p.date.getTime() - Date.UTC(2026, 6, 1), p.value])).toEqual([
      ["$0", 0, 0],
      ["$18,201", 18201, 15],
      ["$190,001", 190001, 17],
      ["$190,001+", 256501, 17],
    ]);
  });

  it("reads a period without the in-force marker the page script adds", () => {
    const table = makeTable(`
      <tr><th>2026-27 <span class="rate-current">In force today</span></th><td>$69,883</td></tr>
      <tr><th>2019-20</th><td>$57,581</td></tr>
      <tr><th>2020-21</th><td>$59,136</td></tr>
    `);
    const points = parseRateTable(table, { mode: "time-series", unit: "aud" });
    expect(points.map((p) => [p.label, p.value])).toEqual([["2019-20", 57581], ["2020-21", 59136], ["2026-27", 69883]]);
    expect(points[2]?.label).toBe("2026-27");
  });
});

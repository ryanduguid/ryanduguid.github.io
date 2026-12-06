import { describe, expect, it } from "vitest";
import { buildCalculatorChartModel } from "./calculatorSeries";

describe("calculatorSeries", () => {
  it("builds cash forecast series with and without buffer", () => {
    expect(buildCalculatorChartModel({ calculator: "cash", extra: {} })).toBeNull();
    const m = buildCalculatorChartModel({
      calculator: "cash",
      extra: {
        buffer: 1000,
        dates: [{ start: "2026-10-01", end: "2026-10-07" }],
        rows: [{ week: 1, opening: 200, receipts: 1000, payments: 300, closing: 900 }],
      },
    });
    expect(m?.referenceLine?.value).toBe(1000);
    expect(m?.points[0]).toMatchObject({ label: "Wk 1", closing: 900 });

    const noBuf = buildCalculatorChartModel({
      calculator: "cash",
      extra: {
        buffer: 0,
        dates: [],
        rows: [{ week: 1, opening: 200, receipts: 0, payments: 0, closing: 200 }],
      },
    });
    expect(noBuf?.referenceLine).toBeUndefined();
  });

  it("builds super-projection, div7a-schedule, loan, tofa, payday, and deferred-revenue models", () => {
    expect(buildCalculatorChartModel({ calculator: "super-projection" })).toBeNull();
    expect(
      buildCalculatorChartModel({
        calculator: "super-projection",
        extra: [{ age: 31, balance: 50000, present: 48000 }],
      })?.points[0]
    ).toMatchObject({ label: "Age 31", balance: 50000, present: 48000 });

    expect(buildCalculatorChartModel({ calculator: "div7a-schedule", result: {} })).toBeNull();
    expect(
      buildCalculatorChartModel({
        calculator: "div7a-schedule",
        result: {
          table: [["2026-27", "8.77%", "$100", "$20", "$20", "$8", "$12", "$88", "$0", "Not worked"]],
        },
      })?.points[0]
    ).toMatchObject({ label: "2026-27", closing: 88, interest: 8 });

    expect(buildCalculatorChartModel({ calculator: "loan", result: {} })).toBeNull();
    expect(
      buildCalculatorChartModel({
        calculator: "loan",
        result: {
          tables: {
            schedule: [
              ["1", "1 Aug 2026", "$1,000", "$500", "$10", "$490", "$510"],
              ["Balloon", "1 Sep 2026", "$510", "$512", "$2", "$510", "$0"],
            ],
          },
        },
      })?.points.map((p) => [p.label, p.closing])
    ).toEqual([
      ["#1", 510],
      ["Balloon", 0],
    ]);

    expect(buildCalculatorChartModel({ calculator: "tofa-accruals", result: {} })).toBeNull();
    expect(
      buildCalculatorChartModel({
        calculator: "tofa-accruals",
        result: {
          tables: {
            intervals: [
              ["1", "2026-07-01 to 2026-12-31", "$100", "$5", "$0", "$105"],
              ["2", "2027-01-01 to 2027-06-30", "−$2,000.00", "−$10,000.00", "$0", "−$12,000.00"],
            ],
          },
        },
      })?.points
    ).toMatchObject([
      { label: "Int 1", closing: 105, accrual: 5 },
      { label: "Int 2", closing: -12000, accrual: -10000 },
    ]);

    expect(buildCalculatorChartModel({ calculator: "payday-cashflow" })).toBeNull();
    expect(
      buildCalculatorChartModel({
        calculator: "payday-cashflow",
        extra: {
          paydays: [{ payday: "2026-07-10", due: "2026-07-21", sg: 300, daysEarlier: 99, ahead: 300 }],
        },
      })?.points[0]
    ).toMatchObject({ label: "21 Jul", ahead: 300, sg: 300 });

    expect(buildCalculatorChartModel({ calculator: "deferred-revenue", result: {} })).toBeNull();
    expect(
      buildCalculatorChartModel({
        calculator: "deferred-revenue",
        result: {
          tables: { periods: [["30 Sept 2026", "$3,000", "$3,000", "$9,000", "$0", "$0"]] },
        },
      })?.points[0]
    ).toMatchObject({ label: "P1", recognised: 3000, liability: 9000 });

    expect(buildCalculatorChartModel({ calculator: "unknown" })).toBeNull();
  });

  it("plots short and unreadable table rows at nil on fallback dates and labels", () => {
    expect(
      buildCalculatorChartModel({
        calculator: "div7a-schedule",
        result: { table: [[], ["Later", "", "", "", "", "n/a", "", "n/a"]] },
      })?.points
    ).toMatchObject([
      { date: new Date(Date.UTC(2027, 5, 30)), label: "Yr 1", closing: 0, interest: 0 },
      { date: new Date(Date.UTC(2028, 5, 30)), label: "Later", closing: 0, interest: 0 },
    ]);
    expect(
      buildCalculatorChartModel({ calculator: "tofa-accruals", result: { tables: { intervals: [[]] } } })?.points[0]
    ).toMatchObject({ date: new Date(Date.UTC(2026, 6, 1)), closing: 0, accrual: 0 });
  });
});

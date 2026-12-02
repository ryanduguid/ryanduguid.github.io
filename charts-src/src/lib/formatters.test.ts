import { describe, expect, it } from "vitest";
import {
  formatAccountingAud,
  formatAudCompact,
  formatAudPrecise,
  formatDayShort,
  formatPercent,
  formatTickerDate,
} from "./formatters";

describe("formatters", () => {
  it("formats whole and negative accounting AUD amounts", () => {
    expect(formatAccountingAud(67320)).toBe("$67,320");
    expect(formatAccountingAud(0)).toBe("$0");
    expect(formatAccountingAud(-25160)).toBe("($25,160)");
  });

  it("formats precise AUD with and without cents", () => {
    expect(formatAudPrecise(35957.55)).toBe("$35,957.55");
    expect(formatAudPrecise(1000)).toBe("$1,000");
    expect(formatAudPrecise(-1234.5)).toBe("($1,234.50)");
    expect(formatAudPrecise(-0.25)).toBe("($0.25)");
    expect(formatAudPrecise(60829.25)).toBe("$60,829.25");
  });

  it("formats compact AUD ticks including millions, thousands, and negatives", () => {
    expect(formatAudCompact(1_500_000)).toBe("$1.5M");
    expect(formatAudCompact(80_000)).toBe("$80k");
    expect(formatAudCompact(1500)).toBe("$1.5k");
    expect(formatAudCompact(500)).toBe("$500");
    expect(formatAudCompact(-40_000)).toBe("($40k)");
    expect(formatAudCompact(0)).toBe("$0");
  });

  it("formats percentages with optional decimals", () => {
    expect(formatPercent(12)).toBe("12%");
    expect(formatPercent(8.77, 2)).toBe("8.77%");
    expect(formatPercent(8.774)).toBe("8.77%");
  });

  it("formats UTC short dates and month-day ticker labels", () => {
    const oct14 = new Date(Date.UTC(2026, 9, 14));
    expect(formatDayShort(oct14)).toBe("14 Oct");
    expect(formatTickerDate(oct14)).toBe("Oct 14");
  });
});

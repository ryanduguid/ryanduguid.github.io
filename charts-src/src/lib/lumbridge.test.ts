import { describe, expect, it } from "vitest";
import {
  buildLumbridgeComparisonData,
  buildLumbridgeDailyData,
  buildLumbridgeStatusText,
  countNegativeRuns,
  getLumbridgeScenario,
  isDelayKey,
  LUMBRIDGE_SCENARIOS,
  stepValueAtDay,
} from "./lumbridge";

describe("lumbridge data model", () => {
  it("validates delay keys", () => {
    for (const k of ["0", "15", "30", "45", "60"] as const) {
      expect(isDelayKey(k)).toBe(true);
      expect(getLumbridgeScenario(k).delay).toBe(k);
    }
    expect(isDelayKey("10")).toBe(false);
  });

  it("computes step values and counts negative runs across delays", () => {
    expect(stepValueAtDay(LUMBRIDGE_SCENARIOS["45"].states, 0)).toBe(30_000);
    expect(stepValueAtDay(LUMBRIDGE_SCENARIOS["45"].states, 36)).toBe(-25_160);
    expect(countNegativeRuns(LUMBRIDGE_SCENARIOS["0"].states)).toBe(0);
    expect(countNegativeRuns(LUMBRIDGE_SCENARIOS["45"].states)).toBe(1);
    expect(countNegativeRuns(LUMBRIDGE_SCENARIOS["60"].states)).toBe(2);
  });

  it("builds 92 daily points and reproduces exact 13 weekly Excel values for 45-day delay", () => {
    const daily = buildLumbridgeDailyData("45");
    expect(daily).toHaveLength(92);
    expect(daily[0].cash).toBe(30_000);
    expect(daily[36].cash).toBe(-25_160);
    expect(daily[91].cash).toBe(67_320);

    const weekly = buildLumbridgeComparisonData("45", "weekly");
    expect(weekly).toHaveLength(13);
    expect(weekly.map((w) => w.delayed)).toEqual([
      16800, 15600, 25520, -11960, -11960, -25160, 17640, 27560, 49680, 36480,
      79280, 67320, 67320,
    ]);

    const dailyComp = buildLumbridgeComparisonData("0", "daily");
    expect(dailyComp).toHaveLength(92);
    expect(dailyComp[0].baseline).toBe(dailyComp[0].delayed);
  });

  it("formats status announcement text including multi-period wording", () => {
    expect(buildLumbridgeStatusText("45")).toContain(
      "45 days (28 Nov receipt): lowest daily cash ($25,160)"
    );
    expect(buildLumbridgeStatusText("60")).toContain("across 2 separate periods");
  });
});

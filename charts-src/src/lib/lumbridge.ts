import { formatTickerDate } from "./formatters";

export type DelayKey = "0" | "15" | "30" | "45" | "60";

export interface LumbridgeScenario {
  readonly delay: DelayKey;
  readonly buttonLabel: string;
  readonly receiptDay: number;
  readonly receiptDateShort: string;
  readonly lowDay: number;
  readonly lowValue: number;
  readonly lowDisplay: string;
  readonly lowNote: string;
  readonly isAlert: boolean;
  readonly states: ReadonlyArray<readonly [number, number]>;
}

export const LUMBRIDGE_PROFIT_BEFORE_TAX = "$35,957.55";
export const LUMBRIDGE_BUFFER = 15_000;
export const LUMBRIDGE_CLOSING = 67_320;
export const LUMBRIDGE_DAYS = 92;

const START_MS = Date.UTC(2026, 9, 1);
const DAY_MS = 86_400_000;

export const LUMBRIDGE_SCENARIOS: Readonly<Record<DelayKey, LumbridgeScenario>> = {
  "0": {
    delay: "0",
    buttonLabel: "0 days",
    receiptDay: 13,
    receiptDateShort: "14 Oct",
    lowDay: 6,
    lowValue: 16_800,
    lowDisplay: "$16,800",
    lowNote: "7 Oct \u00b7 0 days below $0",
    isAlert: false,
    states: [
      [0, 30_000], [6, 16_800], [13, 60_800], [14, 59_600], [19, 52_520],
      [20, 69_520], [27, 32_040], [36, 18_840], [43, 61_640], [50, 71_560],
      [57, 49_680], [67, 36_480], [74, 80_480], [75, 79_280], [78, 72_200],
      [81, 89_200], [84, 67_320],
    ],
  },
  "15": {
    delay: "15",
    buttonLabel: "15 days",
    receiptDay: 28,
    receiptDateShort: "29 Oct",
    lowDay: 27,
    lowValue: -11_960,
    lowDisplay: "($11,960)",
    lowNote: "28 Oct \u00b7 1 day below $0",
    isAlert: true,
    states: [
      [0, 30_000], [6, 16_800], [14, 15_600], [19, 8_520], [20, 25_520],
      [27, -11_960], [28, 32_040], [36, 18_840], [43, 61_640], [50, 71_560],
      [57, 49_680], [67, 36_480], [74, 80_480], [75, 79_280], [78, 72_200],
      [81, 89_200], [84, 67_320],
    ],
  },
  "30": {
    delay: "30",
    buttonLabel: "30 days",
    receiptDay: 43,
    receiptDateShort: "13 Nov",
    lowDay: 36,
    lowValue: -25_160,
    lowDisplay: "($25,160)",
    lowNote: "6 Nov \u00b7 16 days below $0",
    isAlert: true,
    states: [
      [0, 30_000], [6, 16_800], [14, 15_600], [19, 8_520], [20, 25_520],
      [27, -11_960], [36, -25_160], [43, 61_640], [50, 71_560], [57, 49_680],
      [67, 36_480], [74, 80_480], [75, 79_280], [78, 72_200], [81, 89_200],
      [84, 67_320],
    ],
  },
  "45": {
    delay: "45",
    buttonLabel: "45 days",
    receiptDay: 58,
    receiptDateShort: "28 Nov",
    lowDay: 36,
    lowValue: -25_160,
    lowDisplay: "($25,160)",
    lowNote: "6 Nov \u00b7 16 days below $0",
    isAlert: true,
    states: [
      [0, 30_000], [6, 16_800], [14, 15_600], [19, 8_520], [20, 25_520],
      [27, -11_960], [36, -25_160], [43, 17_640], [50, 27_560], [57, 5_680],
      [58, 49_680], [67, 36_480], [74, 80_480], [75, 79_280], [78, 72_200],
      [81, 89_200], [84, 67_320],
    ],
  },
  "60": {
    delay: "60",
    buttonLabel: "60 days",
    receiptDay: 73,
    receiptDateShort: "13 Dec",
    lowDay: 36,
    lowValue: -25_160,
    lowDisplay: "($25,160)",
    lowNote: "6 Nov \u00b7 22 days below $0 (2 periods)",
    isAlert: true,
    states: [
      [0, 30_000], [6, 16_800], [14, 15_600], [19, 8_520], [20, 25_520],
      [27, -11_960], [36, -25_160], [43, 17_640], [50, 27_560], [57, 5_680],
      [67, -7_520], [73, 36_480], [74, 80_480], [75, 79_280], [78, 72_200],
      [81, 89_200], [84, 67_320],
    ],
  },
};

export function isDelayKey(value: string): value is DelayKey {
  return value === "0" || value === "15" || value === "30" || value === "45" || value === "60";
}

export function stepValueAtDay(
  states: ReadonlyArray<readonly [number, number]>,
  day: number
): number {
  let balance = states[0][1];
  for (const [stateDay, value] of states) {
    if (stateDay <= day) {
      balance = value;
    } else {
      break;
    }
  }
  return balance;
}

export function countNegativeRuns(
  states: ReadonlyArray<readonly [number, number]>
): number {
  let runs = 0;
  let inRun = false;
  for (const [, value] of states) {
    if (value < 0) {
      if (!inRun) {
        runs += 1;
        inRun = true;
      }
    } else {
      inRun = false;
    }
  }
  return runs;
}

export interface LumbridgeDailyPoint {
  date: Date;
  label: string;
  day: number;
  cash: number;
  baseline: number;
  [key: string]: unknown;
}

export function getLumbridgeScenario(delay: DelayKey): LumbridgeScenario {
  switch (delay) {
    case "0":
      return LUMBRIDGE_SCENARIOS["0"];
    case "15":
      return LUMBRIDGE_SCENARIOS["15"];
    case "30":
      return LUMBRIDGE_SCENARIOS["30"];
    case "45":
      return LUMBRIDGE_SCENARIOS["45"];
    case "60":
      return LUMBRIDGE_SCENARIOS["60"];
  }
}

export function buildLumbridgeDailyData(delay: DelayKey): LumbridgeDailyPoint[] {
  const scenario = getLumbridgeScenario(delay);
  const baselineStates = LUMBRIDGE_SCENARIOS["0"].states;
  const points: LumbridgeDailyPoint[] = [];
  for (let day = 0; day < LUMBRIDGE_DAYS; day += 1) {
    const date = new Date(START_MS + day * DAY_MS);
    points.push({
      date,
      label: formatTickerDate(date),
      day,
      cash: stepValueAtDay(scenario.states, day),
      baseline: stepValueAtDay(baselineStates, day),
    });
  }
  return points;
}

export interface LumbridgeComparisonPoint {
  date: Date;
  label: string;
  baseline: number;
  delayed: number;
  [key: string]: unknown;
}

export function buildLumbridgeComparisonData(
  delay: DelayKey,
  granularity: "weekly" | "daily"
): LumbridgeComparisonPoint[] {
  const scenario = getLumbridgeScenario(delay);
  const baselineStates = LUMBRIDGE_SCENARIOS["0"].states;
  if (granularity === "daily") {
    return buildLumbridgeDailyData(delay).map((pt) => ({
      date: pt.date,
      label: pt.label,
      baseline: pt.baseline,
      delayed: pt.cash,
    }));
  }
  const points: LumbridgeComparisonPoint[] = [];
  for (let week = 1; week <= 13; week += 1) {
    const day = week * 7;
    const date = new Date(START_MS + day * DAY_MS);
    points.push({
      date,
      label: `Wk ${week}`,
      baseline: stepValueAtDay(baselineStates, day),
      delayed: stepValueAtDay(scenario.states, day),
    });
  }
  return points;
}

export function buildLumbridgeStatusText(delay: DelayKey): string {
  const scenario = getLumbridgeScenario(delay);
  const negPeriods = countNegativeRuns(scenario.states);
  let note = scenario.lowNote.replace(" \u00b7 ", ", ");
  if (negPeriods > 1) {
    note = note.replace(/ \(\d+ periods\)$/, ` across ${negPeriods} separate periods`);
  }
  return `${scenario.buttonLabel} (${scenario.receiptDateShort} receipt): lowest daily cash ${scenario.lowDisplay}, ${note}. Quarterly profit before tax remains ${LUMBRIDGE_PROFIT_BEFORE_TAX}.`;
}

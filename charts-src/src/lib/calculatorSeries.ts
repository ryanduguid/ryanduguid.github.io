import { formatDayShort } from "./formatters";
import { parseNumericCell } from "./parseRateTable";

export interface SeriesDescriptor {
  key: string;
  label: string;
  color: string;
}

export interface CalculatorChartModel {
  title: string;
  chartType: "line" | "area";
  curve: "monotone" | "step";
  referenceLine?: { value: number };
  series: SeriesDescriptor[];
  points: Array<Record<string, unknown> & { date: Date; label: string }>;
}

const ORIGIN_MS = Date.UTC(2026, 6, 1);
const DAY_MS = 86_400_000;

function validIso(iso: unknown): iso is string {
  return typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso)
    && Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso);
}

function validRows<T>(rows: T[] | undefined): rows is T[] {
  return Array.isArray(rows) && rows.length > 0 && rows.length <= 5000 && !rows.includes(undefined as T);
}

function validTable(rows: string[][] | undefined): rows is string[][] {
  return validRows(rows) && rows.every(row => Array.isArray(row) && !!row[0]
    && row.every(cell => typeof cell === "string"));
}

function moneyCell(text: string | undefined): number {
  return parseNumericCell(text ?? "") ?? Number.NaN;
}

export interface CashExtraDetail {
  buffer: number;
  dates: Array<{ start: string; end: string }>;
  rows: Array<{ week: number; opening: number; receipts: number; payments: number; closing: number }>;
}

export interface SuperProjectionExtraRow {
  age: number;
  balance: number;
  present: number;
}

export interface PaydayExtraDetail {
  paydays: Array<{
    payday: string;
    due: string;
    sg: number;
    daysEarlier: number;
    ahead: number;
  }>;
}

export interface CalculatorEventDetail {
  calculator: string;
  result?: {
    table?: string[][];
    tables?: Record<string, string[][]>;
  };
  extra?: unknown;
}

function buildCashModel(extra: unknown): CalculatorChartModel | null {
  const data = extra as CashExtraDetail | undefined;
  if (!validRows(data?.rows) || !Array.isArray(data.dates) || !Number.isFinite(data.buffer)
      || !data.rows.every((row, i) => Number.isInteger(row?.week) && Number.isFinite(row.closing) && validIso(data.dates[i]?.end))) {
    return null;
  }
  return {
    title: "13-week closing cash forecast",
    chartType: "line",
    curve: "monotone",
    referenceLine: data.buffer > 0 ? { value: data.buffer } : undefined,
    series: [{ key: "closing", label: "Closing cash", color: "var(--chart-line-primary)" }],
    points: data.rows.map((row, idx) => ({
      date: new Date(data.dates[idx]!.end),
      label: `Wk ${row.week}`,
      closing: row.closing,
    })),
  };
}

function buildSuperProjectionModel(extra: unknown): CalculatorChartModel | null {
  const schedule = extra as SuperProjectionExtraRow[] | undefined;
  if (!validRows(schedule) || !schedule.every(row => Number.isInteger(row?.age))) {
    return null;
  }
  return {
    title: "Projected superannuation balance",
    chartType: "area",
    curve: "monotone",
    series: [
      { key: "balance", label: "Future dollars", color: "var(--chart-line-primary)" },
      { key: "present", label: "Today\u2019s dollars", color: "var(--chart-line-secondary)" },
    ],
    points: schedule.map((row, idx) => ({
      date: new Date(Date.UTC(2026 + idx, 5, 30)),
      label: `Age ${row.age}`,
      balance: row.balance,
      present: row.present,
    })),
  };
}

function buildDiv7aModel(result: CalculatorEventDetail["result"]): CalculatorChartModel | null {
  const table = result?.table;
  if (!validTable(table) || !table.every(row => /^\d{4}-\d{2}$/.test(row[0]!))) {
    return null;
  }
  return {
    title: "Division 7A unpaid balance and interest",
    chartType: "area",
    curve: "monotone",
    series: [
      { key: "closing", label: "Closing balance", color: "var(--chart-line-primary)" },
      { key: "interest", label: "Yearly interest", color: "var(--chart-line-secondary)" },
    ],
    points: table.map((cells) => {
      const yearStart = Number(cells[0]!.slice(0, 4));
      return {
        date: new Date(Date.UTC(yearStart + 1, 5, 30)),
        label: cells[0]!,
        closing: moneyCell(cells[7]),
        interest: moneyCell(cells[5]),
      };
    }),
  };
}

function buildLoanModel(result: CalculatorEventDetail["result"]): CalculatorChartModel | null {
  const schedule = result?.tables?.schedule;
  if (!validTable(schedule)) {
    return null;
  }
  return {
    title: "Amortising loan balance",
    chartType: "area",
    curve: "monotone",
    series: [{ key: "closing", label: "Closing balance", color: "var(--chart-line-primary)" }],
    points: [{ date: new Date(ORIGIN_MS - 30 * DAY_MS), label: "Opening", closing: moneyCell(schedule[0]![2]) },
      ...schedule.map((cells, idx) => ({
      date: new Date(ORIGIN_MS + idx * 30 * DAY_MS),
      label: cells[0] === "Balloon" ? "Balloon" : `#${cells[0]}`,
      closing: moneyCell(cells[6]),
    }))],
  };
}

function buildTofaModel(result: CalculatorEventDetail["result"]): CalculatorChartModel | null {
  const intervals = result?.tables?.intervals;
  if (!validTable(intervals) || !intervals.every(row => validIso(row[1]?.split(" to ")[0]))) {
    return null;
  }
  return {
    title: "TOFA accruals tax value by interval",
    chartType: "line",
    curve: "monotone",
    series: [
      { key: "closing", label: "Closing tax value", color: "var(--chart-line-primary)" },
      { key: "accrual", label: "Interval accrual", color: "var(--chart-line-secondary)" },
    ],
    points: intervals.map((cells) => ({
      date: new Date(cells[1]!.split(" to ")[0]!),
      label: `Int ${cells[0]}`,
      closing: moneyCell(cells[5]),
      accrual: moneyCell(cells[3]),
    })),
  };
}

function buildPaydayModel(extra: unknown): CalculatorChartModel | null {
  const data = extra as PaydayExtraDetail | undefined;
  if (!validRows(data?.paydays) || !data.paydays.every(row => validIso(row?.due))) {
    return null;
  }
  return {
    title: "Payday Super extra working capital",
    chartType: "area",
    curve: "step",
    series: [
      { key: "ahead", label: "Cumulative earlier SG", color: "var(--chart-line-secondary)" },
      { key: "sg", label: "Payday SG", color: "var(--chart-line-primary)" },
    ],
    points: data.paydays.map((row) => {
      const date = new Date(row.due);
      return {
        date,
        label: formatDayShort(date),
        ahead: row.ahead,
        sg: row.sg,
      };
    }),
  };
}

function buildDeferredRevenueModel(result: CalculatorEventDetail["result"]): CalculatorChartModel | null {
  const periods = result?.tables?.periods;
  if (!validTable(periods)) {
    return null;
  }
  return {
    title: "Revenue recognition and contract liability",
    chartType: "area",
    curve: "monotone",
    series: [
      { key: "recognised", label: "Revenue to date", color: "var(--chart-line-primary)" },
      { key: "liability", label: "Contract liability", color: "var(--chart-line-secondary)" },
    ],
    points: periods.map((cells, idx) => ({
      date: new Date(ORIGIN_MS + idx * 30 * DAY_MS),
      label: `P${idx + 1}`,
      recognised: moneyCell(cells[2]),
      liability: moneyCell(cells[3]),
    })),
  };
}

function buildModel(
  detail: CalculatorEventDetail
): CalculatorChartModel | null {
  switch (detail.calculator) {
    case "cash":
      return buildCashModel(detail.extra);
    case "super-projection":
      return buildSuperProjectionModel(detail.extra);
    case "div7a-schedule":
      return buildDiv7aModel(detail.result);
    case "loan":
      return buildLoanModel(detail.result);
    case "tofa-accruals":
      return buildTofaModel(detail.result);
    case "payday-cashflow":
      return buildPaydayModel(detail.extra);
    case "deferred-revenue":
      return buildDeferredRevenueModel(detail.result);
    default:
      return null;
  }
}

export function buildCalculatorChartModel(detail: CalculatorEventDetail): CalculatorChartModel | null {
  const model = buildModel(detail);
  return model && model.points.every(point => model.series.every(s => Number.isFinite(point[s.key])))
    ? model : null;
}

import { formatTickerDate } from "./formatters";
import { parseNumericCell } from "./parseRateTable";

export type CalculatorKind =
  | "cash"
  | "super-projection"
  | "div7a-schedule"
  | "loan"
  | "tofa-accruals"
  | "payday-cashflow"
  | "deferred-revenue";

export interface SeriesDescriptor {
  key: string;
  label: string;
  color: string;
}

export interface CalculatorChartModel {
  title: string;
  subtitle: string;
  chartType: "line" | "area";
  curve: "monotone" | "step";
  referenceLine?: { value: number; label: string };
  series: SeriesDescriptor[];
  points: Array<Record<string, unknown> & { date: Date; label: string }>;
}

const ORIGIN_MS = Date.UTC(2026, 6, 1);
const DAY_MS = 86_400_000;

function parseDateIso(iso: string, fallbackDays: number): Date {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }
  return new Date(ORIGIN_MS + fallbackDays * DAY_MS);
}

function moneyCell(text: string | undefined): number {
  return parseNumericCell(text ?? "0") ?? 0;
}

export interface CashExtraDetail {
  buffer: number;
  dates: Array<{ start: string; end: string }>;
  rows: Array<{ week: number; opening: number; receipts: number; payments: number; closing: number }>;
}

export interface SuperProjectionExtraRow {
  year: string;
  age: number;
  balance: number;
  present: number;
  contributed: number;
  earnings: number;
  fees: number;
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
  if (!data?.rows?.length) {
    return null;
  }
  return {
    title: "13-week closing cash forecast",
    subtitle: "AUD closing balance by week against the cash buffer.",
    chartType: "line",
    curve: "monotone",
    referenceLine: data.buffer > 0 ? { value: data.buffer, label: "Target buffer" } : undefined,
    series: [{ key: "closing", label: "Closing cash", color: "var(--chart-line-primary)" }],
    points: data.rows.map((row, idx) => ({
      date: parseDateIso(data.dates[idx]?.end ?? "", idx * 7),
      label: `Wk ${row.week}`,
      closing: row.closing,
      receipts: row.receipts,
      payments: row.payments,
    })),
  };
}

function buildSuperProjectionModel(extra: unknown): CalculatorChartModel | null {
  const schedule = extra as SuperProjectionExtraRow[] | undefined;
  if (!schedule?.length) {
    return null;
  }
  return {
    title: "Projected superannuation balance",
    subtitle: "Projected year-end balance in future dollars and today\u2019s dollars.",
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
      contributed: row.contributed,
    })),
  };
}

function buildDiv7aModel(result: CalculatorEventDetail["result"]): CalculatorChartModel | null {
  const table = result?.table;
  if (!table?.length) {
    return null;
  }
  return {
    title: "Division 7A unpaid balance and interest",
    subtitle: "Closing unpaid loan balance and yearly interest across income years.",
    chartType: "area",
    curve: "monotone",
    series: [
      { key: "closing", label: "Closing balance", color: "var(--chart-line-primary)" },
      { key: "interest", label: "Yearly interest", color: "var(--chart-line-secondary)" },
    ],
    points: table.map((cells, idx) => {
      const yearStart = Number(cells[0]?.slice(0, 4)) || 2026 + idx;
      return {
        date: new Date(Date.UTC(yearStart + 1, 5, 30)),
        label: cells[0] ?? `Yr ${idx + 1}`,
        closing: moneyCell(cells[7]),
        interest: moneyCell(cells[5]),
        repayment: moneyCell(cells[4]),
      };
    }),
  };
}

function buildLoanModel(result: CalculatorEventDetail["result"]): CalculatorChartModel | null {
  const schedule = result?.tables?.schedule;
  if (!schedule?.length) {
    return null;
  }
  return {
    title: "Amortising loan balance",
    subtitle: "Closing balance after each payment across the loan term.",
    chartType: "area",
    curve: "monotone",
    series: [{ key: "closing", label: "Closing balance", color: "var(--chart-line-primary)" }],
    points: schedule.map((cells, idx) => ({
      date: new Date(ORIGIN_MS + idx * 30 * DAY_MS),
      label: cells[0] === "Balloon" ? "Balloon" : `#${cells[0]}`,
      closing: moneyCell(cells[6]),
      principal: moneyCell(cells[5]),
      interest: moneyCell(cells[4]),
    })),
  };
}

function buildTofaModel(result: CalculatorEventDetail["result"]): CalculatorChartModel | null {
  const intervals = result?.tables?.intervals;
  if (!intervals?.length) {
    return null;
  }
  return {
    title: "TOFA accruals tax value by interval",
    subtitle: "Closing tax value and accrual gain or loss for each interval.",
    chartType: "line",
    curve: "monotone",
    series: [
      { key: "closing", label: "Closing tax value", color: "var(--chart-line-primary)" },
      { key: "accrual", label: "Interval accrual", color: "var(--chart-line-secondary)" },
    ],
    points: intervals.map((cells, idx) => ({
      date: parseDateIso(cells[1]?.split(" to ")[0] ?? "", idx * 30),
      label: `Int ${cells[0]}`,
      closing: moneyCell(cells[5]),
      accrual: moneyCell(cells[3]),
    })),
  };
}

function buildPaydayModel(extra: unknown): CalculatorChartModel | null {
  const data = extra as PaydayExtraDetail | undefined;
  if (!data?.paydays?.length) {
    return null;
  }
  return {
    title: "Payday Super extra working capital",
    subtitle: "Cumulative super guarantee paid earlier than the quarterly due date.",
    chartType: "area",
    curve: "step",
    series: [
      { key: "ahead", label: "Cumulative earlier SG", color: "var(--chart-line-secondary)" },
      { key: "sg", label: "Payday SG", color: "var(--chart-line-primary)" },
    ],
    points: data.paydays.map((row, idx) => {
      const date = parseDateIso(row.due, idx * 14);
      return {
        date,
        label: formatTickerDate(date),
        ahead: row.ahead,
        sg: row.sg,
      };
    }),
  };
}

function buildDeferredRevenueModel(result: CalculatorEventDetail["result"]): CalculatorChartModel | null {
  const periods = result?.tables?.periods;
  if (!periods?.length) {
    return null;
  }
  return {
    title: "Revenue recognition and contract liability",
    subtitle: "Cumulative revenue recognised against remaining contract liability.",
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

export function buildCalculatorChartModel(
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

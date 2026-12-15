import { curveMonotoneX, curveStepAfter } from "d3-shape";
import { MotionConfig } from "motion/react";
import { useMemo } from "react";
import { Area, AreaChart } from "@/bklit/area-chart";
import { Bar } from "@/bklit/bar";
import { BarChart } from "@/bklit/bar-chart";
import { BarXAxis } from "@/bklit/bar-x-axis";
import { ChartTooltip } from "@/bklit/tooltip";
import { Grid } from "@/bklit/grid";
import { Line, LineChart } from "@/bklit/line-chart";
import { XAxis } from "@/bklit/x-axis";
import { YAxis } from "@/bklit/y-axis";
import {
  formatAccountingAud,
  formatAudCompact,
  formatPercent,
} from "@/lib/formatters";
import {
  parseRateTable,
  type RateChartMode,
  type RateChartPoint,
  type RateUnit,
} from "@/lib/parseRateTable";

export type RateChartStyle = "area" | "line" | "bar";

export interface RateChartProps {
  figureEl: HTMLElement;
  animationDuration?: number;
}

interface TooltipRow {
  color: string;
  label: string;
  value: string;
}

function formatRateMetric(value: number, unit: RateUnit): string {
  if (unit === "aud") {
    return formatAccountingAud(value);
  }
  if (unit === "cents") {
    return `${value}c/km`;
  }
  return formatPercent(value, 2);
}

function formatRateAxisTick(value: number, unit: RateUnit): string {
  if (unit === "aud") {
    return formatAudCompact(value);
  }
  if (unit === "cents") {
    return `${Math.round(value)}c`;
  }
  return formatPercent(value);
}

function parseRateMode(raw: string | undefined): RateChartMode {
  return raw === "brackets" ? "brackets" : "time-series";
}

function parseRateUnit(raw: string | undefined): RateUnit {
  return raw === "aud" || raw === "cents" ? raw : "percent";
}

function parseRateStyle(raw: string | undefined): RateChartStyle {
  return raw === "bar" || raw === "line" ? raw : "area";
}

function buildRateTooltipRows(
  point: Record<string, unknown>,
  seriesLabel: string,
  unit: RateUnit
): TooltipRow[] {
  return [{
    color: "var(--chart-line-secondary)",
    label: seriesLabel,
    value: formatRateMetric(Number(point.value ?? 0), unit),
  }];
}

interface RateCanvasProps {
  style: RateChartStyle;
  mode: RateChartMode;
  unit: RateUnit;
  seriesLabel: string;
  points: RateChartPoint[];
  labels: string[];
  animationDuration: number;
}

function RateBarCanvas({
  unit,
  seriesLabel,
  points,
  animationDuration,
}: RateCanvasProps) {
  return (
    <BarChart
      data={points}
      xDataKey="label"
      margin={{ top: 20, right: 24, bottom: 44, left: 62 }}
      aspectRatio="auto"
      className="bklit-chart-surface"
      animationDuration={animationDuration}
    >
      <Grid horizontal numTicksRows={4} />
      <Bar dataKey="value" fill="var(--chart-line-secondary)" lineCap="round" />
      <BarXAxis maxLabels={{ base: 3, sm: 5, lg: 8 }} />
      <YAxis numTicks={4} formatValue={(val) => formatRateAxisTick(val, unit)} />
      <ChartTooltip
        showDatePill={false}
        showCrosshair={false}
        rows={(row) => buildRateTooltipRows(row, seriesLabel, unit)}
      />
    </BarChart>
  );
}

// Room for the last x label, which is centred on the final point and can be 100px wide ("Oct to Dec 2026").
const RIGHT_MARGIN = 56;

function RateTimeSeriesCanvas({
  style,
  mode,
  unit,
  seriesLabel,
  points,
  labels,
  animationDuration,
}: RateCanvasProps) {
  const curve = mode === "brackets" ? curveStepAfter : curveMonotoneX;
  const formatTick = (val: number) => formatRateAxisTick(val, unit);
  // A bracket chart ends on the last threshold's "+" point, so the step before it carries no axis label of its own; the tooltip still names it.
  const axisLabels = mode === "brackets" ? labels.map((label, i) => (i === labels.length - 2 ? "" : label)) : labels;
  const rowsRenderer = (row: Record<string, unknown>) =>
    buildRateTooltipRows(row, seriesLabel, unit);
  const grid = <Grid horizontal numTicksRows={4} />;
  const axes = (
    <>
      <XAxis numTicks={{ base: Math.min(3, points.length), sm: Math.min(5, points.length) }} tickMode="data" labels={axisLabels} />
      <YAxis numTicks={4} formatValue={formatTick} />
      <ChartTooltip showDatePill dateLabels={labels} rows={rowsRenderer} />
    </>
  );
  // The series stays a direct child of the chart: the area chart reads only
  // direct children to fit its y axis to the data.
  if (style === "line") {
    return (
      <LineChart data={points} margin={{ top: 20, right: RIGHT_MARGIN, bottom: 44, left: 62 }} aspectRatio="auto" className="bklit-chart-surface" animationDuration={animationDuration}>
        {grid}
        <Line curve={curve} dataKey="value" stroke="var(--chart-line-secondary)" strokeWidth={2.5} fadeEdges={false} />
        {axes}
      </LineChart>
    );
  }
  return (
    <AreaChart data={points} margin={{ top: 20, right: RIGHT_MARGIN, bottom: 44, left: 62 }} aspectRatio="auto" className="bklit-chart-surface" animationDuration={animationDuration}>
      {grid}
      <Area curve={curve} dataKey="value" fill="var(--chart-line-secondary)" stroke="var(--chart-line-secondary)" fillOpacity={0.22} strokeWidth={2} fadeEdges={false} />
      {axes}
    </AreaChart>
  );
}

export function RateChart({
  figureEl,
  animationDuration = 650,
}: RateChartProps) {
  const mode = parseRateMode(figureEl.dataset.rateMode);
  const unit = parseRateUnit(figureEl.dataset.rateUnit);
  const style = parseRateStyle(figureEl.dataset.rateStyle);
  const tableIndex = Number(figureEl.dataset.rateTableIndex ?? "0");
  const valueColumn = Number(figureEl.dataset.rateValueCol ?? "1");
  const labelColumn = Number(figureEl.dataset.rateLabelCol ?? "0");
  const seriesLabel = figureEl.dataset.rateSeriesLabel ?? "Rate";

  const points = useMemo(() => {
    const scope = figureEl.ownerDocument.querySelector("main") ?? figureEl.ownerDocument;
    const table = scope.querySelectorAll("table").item(tableIndex);
    if (!(table instanceof HTMLTableElement)) {
      return [];
    }
    return parseRateTable(table, { mode, unit, valueColumn, labelColumn });
  }, [figureEl, labelColumn, mode, tableIndex, unit, valueColumn]);

  const labels = useMemo(() => points.map((pt) => pt.label), [points]);
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) {
    return null;
  }

  const endpoint = (point: RateChartPoint) =>
    `${point.label ?? ""} ${formatRateMetric(point.value ?? 0, unit)}`.trim();
  const canvasProps: RateCanvasProps = {
    style,
    mode,
    unit,
    seriesLabel,
    points,
    labels,
    animationDuration,
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="bklit-chart-host bklit-chart-host--compact"
        role="img"
        aria-label={`${seriesLabel}. First ${endpoint(first)}. Last ${endpoint(last)}.`}
      >
        {style === "bar" ? <RateBarCanvas {...canvasProps} /> : <RateTimeSeriesCanvas {...canvasProps} />}
      </div>
    </MotionConfig>
  );
}

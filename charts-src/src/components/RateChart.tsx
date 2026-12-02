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

interface RateCanvasProps {
  style: RateChartStyle;
  points: RateChartPoint[];
  labels: string[];
  curve: typeof curveStepAfter | typeof curveMonotoneX;
  animationDuration: number;
  formatTick: (v: number) => string;
  rowsRenderer: (point: Record<string, unknown>) => TooltipRow[];
}

function RateBarCanvas({
  points,
  animationDuration,
  formatTick,
  rowsRenderer,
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
      <BarXAxis showAllLabels={points.length <= 8} />
      <YAxis numTicks={4} formatValue={formatTick} />
      <ChartTooltip showDatePill={false} showCrosshair={false} rows={rowsRenderer} />
    </BarChart>
  );
}

function RateTimeSeriesCanvas({
  style,
  points,
  labels,
  curve,
  animationDuration,
  formatTick,
  rowsRenderer,
}: RateCanvasProps) {
  const shared = (
    <>
      <Grid horizontal numTicksRows={4} />
      {style === "line" ? (
        <Line curve={curve} dataKey="value" stroke="var(--chart-line-secondary)" strokeWidth={2.5} fadeEdges={false} />
      ) : (
        <Area curve={curve} dataKey="value" fill="var(--chart-line-secondary)" stroke="var(--chart-line-secondary)" fillOpacity={0.22} strokeWidth={2} fadeEdges={false} />
      )}
      <XAxis numTicks={{ base: Math.min(3, points.length), sm: Math.min(5, points.length) }} tickMode="data" labels={labels} />
      <YAxis numTicks={4} formatValue={formatTick} />
      <ChartTooltip showDatePill dateLabels={labels} rows={rowsRenderer} />
    </>
  );
  if (style === "line") {
    return (
      <LineChart data={points} margin={{ top: 20, right: 32, bottom: 44, left: 62 }} aspectRatio="" className="bklit-chart-surface" animationDuration={animationDuration}>
        {shared}
      </LineChart>
    );
  }
  return (
    <AreaChart data={points} margin={{ top: 20, right: 32, bottom: 44, left: 62 }} aspectRatio="auto" className="bklit-chart-surface" animationDuration={animationDuration}>
      {shared}
    </AreaChart>
  );
}

export function RateChart({
  figureEl,
  animationDuration = 650,
}: RateChartProps) {
  const mode = (figureEl.dataset.rateMode as RateChartMode | undefined) ?? "time-series";
  const unit = (figureEl.dataset.rateUnit as RateUnit | undefined) ?? "percent";
  const style = (figureEl.dataset.rateStyle as RateChartStyle | undefined) ?? "area";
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
    return parseRateTable(table, { mode, unit, tableIndex, valueColumn, labelColumn, seriesLabel });
  }, [figureEl, labelColumn, mode, seriesLabel, tableIndex, unit, valueColumn]);

  const labels = useMemo(() => points.map((pt) => pt.label), [points]);
  if (points.length === 0) {
    return null;
  }

  const canvasProps: RateCanvasProps = {
    style,
    points,
    labels,
    curve: mode === "brackets" ? curveStepAfter : curveMonotoneX,
    animationDuration,
    formatTick: (v) => formatRateAxisTick(v, unit),
    rowsRenderer: (point) => [{
      color: "var(--chart-line-secondary)",
      label: seriesLabel,
      value: formatRateMetric(Number(point.value ?? 0), unit),
    }],
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="bklit-chart-host bklit-chart-host--compact"
        role="img"
        aria-label={`${seriesLabel}: ${points[0]?.label ?? ""} to ${points[points.length - 1]?.label ?? ""}`}
      >
        {style === "bar" ? <RateBarCanvas {...canvasProps} /> : <RateTimeSeriesCanvas {...canvasProps} />}
      </div>
    </MotionConfig>
  );
}

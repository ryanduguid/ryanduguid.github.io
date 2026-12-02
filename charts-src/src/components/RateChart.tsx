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
  type RateUnit,
} from "@/lib/parseRateTable";

export type RateChartStyle = "area" | "line" | "bar";

export interface RateChartProps {
  figureEl: HTMLElement;
  animationDuration?: number;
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

export function RateChart({
  figureEl,
  animationDuration = 650,
}: RateChartProps) {
  const mode = (figureEl.dataset.rateMode as RateChartMode) || "time-series";
  const unit = (figureEl.dataset.rateUnit as RateUnit) || "percent";
  const style = (figureEl.dataset.rateStyle as RateChartStyle) || "area";
  const tableIndex = Number(figureEl.dataset.rateTableIndex ?? "0");
  const valueColumn = Number(figureEl.dataset.rateValueCol ?? "1");
  const labelColumn = Number(figureEl.dataset.rateLabelCol ?? "0");
  const seriesLabel = figureEl.dataset.rateSeriesLabel || "Rate";

  const points = useMemo(() => {
    const doc = figureEl.ownerDocument;
    const scope = doc.querySelector("main") ?? doc;
    const table = scope.querySelectorAll("table").item(tableIndex);
    if (!(table instanceof HTMLTableElement)) {
      return [];
    }
    return parseRateTable(table, {
      mode,
      unit,
      tableIndex,
      valueColumn,
      labelColumn,
      seriesLabel,
    });
  }, [figureEl, labelColumn, mode, seriesLabel, tableIndex, unit, valueColumn]);

  const labels = useMemo(() => points.map((pt) => pt.label), [points]);

  if (points.length === 0) {
    return null;
  }

  const curve = mode === "brackets" ? curveStepAfter : curveMonotoneX;
  const formatTick = (v: number) => formatRateAxisTick(v, unit);
  const rowsRenderer = (point: Record<string, unknown>) => [
    {
      color: "var(--chart-line-secondary)",
      label: seriesLabel,
      value: formatRateMetric(Number(point.value ?? 0), unit),
    },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="bklit-chart-host bklit-chart-host--compact"
        role="img"
        aria-label={`${seriesLabel}: ${points[0]?.label ?? ""} to ${points[points.length - 1]?.label ?? ""}`}
      >
        {style === "bar" ? (
          <BarChart
            data={points}
            xDataKey="label"
            margin={{ top: 20, right: 24, bottom: 44, left: 62 }}
            aspectRatio="auto"
            className="bklit-chart-surface"
            animationDuration={animationDuration}
          >
            <Grid horizontal numTicksRows={4} />
            <Bar
              dataKey="value"
              fill="var(--chart-line-secondary)"
              lineCap="round"
            />
            <BarXAxis showAllLabels={points.length <= 8} />
            <YAxis numTicks={4} formatValue={formatTick} />
            <ChartTooltip
              showDatePill={false}
              showCrosshair={false}
              rows={rowsRenderer}
            />
          </BarChart>
        ) : style === "line" ? (
          <LineChart
            data={points}
            margin={{ top: 20, right: 32, bottom: 44, left: 62 }}
            aspectRatio=""
            className="bklit-chart-surface"
            animationDuration={animationDuration}
          >
            <Grid horizontal numTicksRows={4} />
            <Line
              curve={curve}
              dataKey="value"
              stroke="var(--chart-line-secondary)"
              strokeWidth={2.5}
              fadeEdges={false}
            />
            <XAxis
              numTicks={{ base: Math.min(3, points.length), sm: Math.min(5, points.length) }}
              tickMode="data"
              labels={labels}
            />
            <YAxis numTicks={4} formatValue={formatTick} />
            <ChartTooltip
              showDatePill
              dateLabels={labels}
              rows={rowsRenderer}
            />
          </LineChart>
        ) : (
          <AreaChart
            data={points}
            margin={{ top: 20, right: 32, bottom: 44, left: 62 }}
            aspectRatio="auto"
            className="bklit-chart-surface"
            animationDuration={animationDuration}
          >
            <Grid horizontal numTicksRows={4} />
            <Area
              curve={curve}
              dataKey="value"
              fill="var(--chart-line-secondary)"
              stroke="var(--chart-line-secondary)"
              fillOpacity={0.22}
              strokeWidth={2}
              fadeEdges={false}
            />
            <XAxis
              numTicks={{ base: Math.min(3, points.length), sm: Math.min(5, points.length) }}
              tickMode="data"
              labels={labels}
            />
            <YAxis numTicks={4} formatValue={formatTick} />
            <ChartTooltip
              showDatePill
              dateLabels={labels}
              rows={rowsRenderer}
            />
          </AreaChart>
        )}
      </div>
    </MotionConfig>
  );
}

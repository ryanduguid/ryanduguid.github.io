import { curveMonotoneX, curveStepAfter } from "d3-shape";
import { MotionConfig } from "motion/react";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { Area, AreaChart } from "@/bklit/area-chart";
import { ChartTooltip } from "@/bklit/tooltip";
import { Grid } from "@/bklit/grid";
import { Line, LineChart } from "@/bklit/line-chart";
import { ReferenceArea } from "@/bklit/reference-area";
import { XAxis } from "@/bklit/x-axis";
import { YAxis } from "@/bklit/y-axis";
import {
  buildCalculatorChartModel,
  type CalculatorChartModel,
  type CalculatorEventDetail,
} from "@/lib/calculatorSeries";
import { formatAudCompact, formatAudPrecise } from "@/lib/formatters";

export interface CalculatorChartProps {
  figureEl: HTMLElement;
  animationDuration?: number;
}

interface FormWithCachedChart extends HTMLFormElement {
  __duguidLastChartDetail?: CalculatorEventDetail;
  __duguidChartDirty?: boolean;
}

function useCalculatorChartState(figureEl: HTMLElement, calculator: string) {
  const findForm = () => Array.from(figureEl.ownerDocument.querySelectorAll<FormWithCachedChart>("form[data-calculator]"))
    .find(form => form.dataset.calculator === calculator);
  const [detail, setDetail] = useState(() => {
    const form = findForm();
    return form?.__duguidLastChartDetail ?? null;
  });
  const [stale, setStale] = useState(() => {
    const form = findForm();
    return Boolean(form?.__duguidChartDirty);
  });

  useEffect(() => {
    const form = findForm();
    if (!form) {
      return undefined;
    }
    if (form.__duguidLastChartDetail) {
      setDetail(form.__duguidLastChartDetail);
    }
    setStale(Boolean(form.__duguidChartDirty));

    const onPreviewOrResult = (event: Event) => {
      const custom = event as CustomEvent<CalculatorEventDetail>;
      if (custom.detail) {
        form.__duguidLastChartDetail = custom.detail;
        setDetail(custom.detail);
        setStale(false);
      }
    };
    const onInvalid = () => {
      setDetail(null);
      setStale(false);
    };
    const onDirty = () => {
      setStale(true);
    };

    form.addEventListener("duguid:calculator-preview", onPreviewOrResult);
    form.addEventListener("duguid:calculator-result", onPreviewOrResult);
    form.addEventListener("duguid:calculator-dirty", onDirty);
    form.addEventListener("duguid:calculator-invalid", onInvalid);
    return () => {
      form.removeEventListener("duguid:calculator-preview", onPreviewOrResult);
      form.removeEventListener("duguid:calculator-result", onPreviewOrResult);
      form.removeEventListener("duguid:calculator-dirty", onDirty);
      form.removeEventListener("duguid:calculator-invalid", onInvalid);
    };
  }, [calculator, figureEl]);

  return { detail, stale };
}

function CalculatorChartCanvas({
  model,
  animationDuration,
}: {
  model: CalculatorChartModel;
  animationDuration: number;
}) {
  const labels = model.points.map((pt) => pt.label);
  const curve = model.curve === "step" ? curveStepAfter : curveMonotoneX;
  const tooltipRows = (point: Record<string, unknown>) =>
    model.series.map((s) => ({
      color: s.color,
      label: s.label,
      value: formatAudPrecise(Number(point[s.key])),
    }));
  const shared = (
    <>
      <Grid highlightRowValues={[0]} horizontal numTicksRows={4} />
      {model.referenceLine ? (
        <ReferenceArea
          y1={0}
          y2={model.referenceLine.value}
          fill="var(--colour-paper-raised)"
          fillOpacity={0.35}
          stroke="var(--colour-ink-soft)"
          strokeStyle="dashed"
          fadeEdges={false}
        />
      ) : null}
      <XAxis numTicks={{ base: Math.min(3, model.points.length), sm: Math.min(5, model.points.length) }} tickMode="data" labels={labels} />
      <YAxis numTicks={4} formatValue={formatAudCompact} />
      <ChartTooltip showDatePill dateLabels={labels} rows={tooltipRows} />
    </>
  );

  if (model.chartType === "area") {
    return (
      <AreaChart data={model.points} margin={{ top: 20, right: 32, bottom: 44, left: 64 }} aspectRatio="auto" className="bklit-chart-surface" animationDuration={animationDuration}>
        {model.series.map((s, index) => (
          <Area key={s.key} curve={curve} dataKey={s.key} fill={s.color} stroke={s.color} fillOpacity={0.18} strokeWidth={2} fadeEdges={false} dashFromIndex={index ? 0 : undefined} />
        ))}
        {shared}
      </AreaChart>
    );
  }
  return (
    <LineChart data={model.points} margin={{ top: 20, right: 32, bottom: 44, left: 64 }} aspectRatio="auto" className="bklit-chart-surface" animationDuration={animationDuration}>
      {model.series.map((s, index) => (
        <Line key={s.key} curve={curve} dataKey={s.key} stroke={s.color} strokeWidth={2.5} fadeEdges={false} dashFromIndex={index ? 0 : undefined} />
      ))}
      {shared}
    </LineChart>
  );
}

export function CalculatorChart({
  figureEl,
  animationDuration = 650,
}: CalculatorChartProps) {
  const calculator = figureEl.dataset.calculator ?? "";
  const { detail, stale } = useCalculatorChartState(figureEl, calculator);

  const model = useMemo(
    () => (detail ? buildCalculatorChartModel(detail) : null),
    [detail]
  );

  if (!model || model.points.length === 0) {
    return (
      <div className="bklit-chart-empty" role="status">
        Enter values and select Calculate to update the chart.
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="bklit-chart-panel">
        <div className="bklit-chart-toolbar">
          <div className="bklit-chart-legend">
            {model.series.map((s, index) => (
              <span className="bklit-chart-legend-item" key={s.key}>
                {/* Later series are dashed on the chart and in the legend, so colour is not the only cue. */}
                <span
                  className={index ? "bklit-chart-legend-swatch bklit-chart-legend-swatch--dashed" : "bklit-chart-legend-swatch"}
                  style={index ? ({ "--swatch": s.color } as CSSProperties) : { backgroundColor: s.color }}
                />
                {s.label}
              </span>
            ))}
          </div>
          {stale ? (
            <span className="bklit-chart-stale">Inputs changed; select Calculate to refresh</span>
          ) : null}
        </div>
        <div className="bklit-chart-host bklit-chart-host--compact" role="img" aria-label={model.title}>
          <CalculatorChartCanvas model={model} animationDuration={animationDuration} />
        </div>
        <details>
          <summary>Chart values</summary>
          <ol>
            {model.points.map((point, i) => (
              <li key={i}>
                {point.label} {model.series.map(s => `${s.label} ${formatAudPrecise(Number(point[s.key]))}`).join(", ")}
              </li>
            ))}
          </ol>
        </details>
      </div>
    </MotionConfig>
  );
}

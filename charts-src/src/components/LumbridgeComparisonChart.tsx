import { curveStepAfter } from "d3-shape";
import { MotionConfig } from "motion/react";
import { useMemo, useState } from "react";
import { ChartTooltip } from "@/bklit/tooltip";
import { Grid } from "@/bklit/grid";
import { Line, LineChart } from "@/bklit/line-chart";
import { ProfitLossLine, profitLossColor } from "@/bklit/profit-loss-line";
import { ReferenceArea } from "@/bklit/reference-area";
import { XAxis } from "@/bklit/x-axis";
import { YAxis } from "@/bklit/y-axis";
import { formatAccountingAud, formatAudCompact } from "@/lib/formatters";
import {
  buildLumbridgeComparisonData,
  type DelayKey,
  getLumbridgeScenario,
  LUMBRIDGE_BUFFER,
  LUMBRIDGE_PROFIT_BEFORE_TAX,
  type LumbridgeScenario,
} from "@/lib/lumbridge";

const DELAYS: readonly DelayKey[] = ["0", "15", "30", "45", "60"];

interface ComparisonHeaderProps {
  delay: DelayKey;
  granularity: "weekly" | "daily";
  scenario: LumbridgeScenario;
  onSelectDelay: (key: DelayKey) => void;
  onSelectGranularity: (mode: "weekly" | "daily") => void;
}

function ComparisonHeader({
  delay,
  granularity,
  scenario,
  onSelectDelay,
  onSelectGranularity,
}: ComparisonHeaderProps) {
  return (
    <>
      <div className="bklit-chart-toolbar">
        <div className="bklit-chart-chip-group" role="group" aria-label="Receipt delay comparison">
          {DELAYS.map((key) => (
            <button
              key={key}
              type="button"
              className="bklit-chart-chip"
              aria-pressed={delay === key}
              onClick={() => {
                onSelectDelay(key);
              }}
            >
              {key}d
            </button>
          ))}
        </div>
        <div className="bklit-chart-chip-group" role="group" aria-label="Granularity">
          <button
            type="button"
            className="bklit-chart-chip"
            aria-pressed={granularity === "weekly"}
            onClick={() => {
              onSelectGranularity("weekly");
            }}
          >
            Weekly
          </button>
          <button
            type="button"
            className="bklit-chart-chip"
            aria-pressed={granularity === "daily"}
            onClick={() => {
              onSelectGranularity("daily");
            }}
          >
            Daily
          </button>
        </div>
      </div>

      <dl className="bklit-chart-summary">
        <div>
          <dt>Quarterly profit</dt>
          <dd className="tabular-nums">{LUMBRIDGE_PROFIT_BEFORE_TAX}</dd>
        </div>
        <div>
          <dt>{scenario.buttonLabel} low</dt>
          <dd className="tabular-nums">{scenario.lowDisplay}</dd>
        </div>
        <div>
          <dt>Timing impact</dt>
          <dd>{scenario.lowNote}</dd>
        </div>
      </dl>

      <div className="bklit-chart-legend">
        <span className="bklit-chart-legend-item">
          <span
            className="bklit-chart-legend-swatch"
            style={{ backgroundColor: "var(--chart-positive)" }}
          />
          {scenario.buttonLabel} closing cash
        </span>
        <span className="bklit-chart-legend-item">
          <span
            className="bklit-chart-legend-swatch"
            style={{ backgroundColor: "var(--colour-ink-soft)" }}
          />
          On-time baseline (0d)
        </span>
      </div>
    </>
  );
}

export interface LumbridgeComparisonChartProps {
  initialDelay?: DelayKey;
  animationDuration?: number;
}

export function LumbridgeComparisonChart({
  initialDelay = "45",
  animationDuration = 750,
}: LumbridgeComparisonChartProps) {
  const [delay, setDelay] = useState<DelayKey>(initialDelay);
  const [granularity, setGranularity] = useState<"weekly" | "daily">("weekly");

  const scenario = getLumbridgeScenario(delay);
  const points = useMemo(
    () => buildLumbridgeComparisonData(delay, granularity),
    [delay, granularity]
  );
  const labels = useMemo(() => points.map((pt) => pt.label), [points]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="bklit-chart-panel"
        data-state={scenario.isAlert ? "alert" : "ok"}
      >
        <ComparisonHeader
          delay={delay}
          granularity={granularity}
          scenario={scenario}
          onSelectDelay={setDelay}
          onSelectGranularity={setGranularity}
        />

        <div
          className="bklit-chart-host"
          role="img"
          aria-label={`Lumbridge closing cash comparison: 0 days baseline versus ${scenario.buttonLabel} delay (${scenario.lowDisplay} lowest cash)`}
        >
          <LineChart
            data={points}
            margin={{ top: 20, right: 32, bottom: 44, left: 66 }}
            aspectRatio=""
            className="bklit-chart-surface"
            animationDuration={animationDuration}
            revealSignature="lumbridge-comparison"
          >
            <Grid highlightRowValues={[0]} horizontal numTicksRows={4} />
            <ReferenceArea
              y1={0}
              y2={LUMBRIDGE_BUFFER}
              fill="var(--colour-paper-raised)"
              fillOpacity={0.35}
              stroke="var(--colour-ink-soft)"
              strokeStyle="dashed"
              fadeEdges={false}
            />
            <Line
              curve={curveStepAfter}
              dataKey="baseline"
              stroke="var(--colour-ink-soft)"
              strokeWidth={1.75}
              dashFromIndex={0}
              dashArray="4,4"
              fadeEdges={false}
            />
            <Line
              curve={curveStepAfter}
              dataKey="delayed"
              fadeEdges={false}
              showHighlight={false}
              stroke="transparent"
              strokeWidth={0}
            />
            <ProfitLossLine
              curve={curveStepAfter}
              dataKey="delayed"
              strokeWidth={2.5}
              positiveColor="var(--chart-positive)"
              negativeColor="var(--chart-negative)"
            />
            <XAxis numTicks={4} tickMode="data" labels={labels} />
            <YAxis numTicks={5} formatValue={formatAudCompact} />
            <ChartTooltip
              showDatePill
              dateLabels={labels}
              rows={(point) => {
                const delayed = Number(point.delayed ?? 0);
                const baseline = Number(point.baseline ?? 0);
                return [
                  {
                    color: profitLossColor(delayed),
                    label: `${scenario.buttonLabel} cash`,
                    value: formatAccountingAud(delayed),
                  },
                  {
                    color: "var(--colour-ink-soft)",
                    label: "0-day baseline",
                    value: formatAccountingAud(baseline),
                  },
                ];
              }}
            />
          </LineChart>
        </div>
      </div>
    </MotionConfig>
  );
}

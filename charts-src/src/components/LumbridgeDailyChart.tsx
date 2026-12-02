import { curveStepAfter } from "d3-shape";
import { MotionConfig } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { ChartTooltip } from "@/bklit/tooltip";
import { Grid } from "@/bklit/grid";
import { Line, LineChart } from "@/bklit/line-chart";
import { ProfitLossLine, profitLossColor } from "@/bklit/profit-loss-line";
import { ReferenceArea } from "@/bklit/reference-area";
import { XAxis } from "@/bklit/x-axis";
import { YAxis } from "@/bklit/y-axis";
import { formatAccountingAud, formatAudCompact } from "@/lib/formatters";
import {
  buildLumbridgeDailyData,
  buildLumbridgeStatusText,
  type DelayKey,
  getLumbridgeScenario,
  isDelayKey,
  LUMBRIDGE_BUFFER,
} from "@/lib/lumbridge";

function readSelectedDelay(containerEl: HTMLElement): DelayKey {
  const checked = containerEl.querySelector<HTMLInputElement>(
    "[data-cash-controls] input:checked"
  );
  if (checked && isDelayKey(checked.value)) {
    return checked.value;
  }
  return "45";
}

export function syncLumbridgeDom(
  containerEl: HTMLElement,
  delay: DelayKey,
  announce: boolean
): void {
  const scenario = getLumbridgeScenario(delay);
  containerEl.setAttribute("data-state", scenario.isAlert ? "alert" : "ok");

  const minVal = containerEl.querySelector("[data-cash-min-value]");
  if (minVal) {
    minVal.textContent = scenario.lowDisplay;
  }
  const minNote = containerEl.querySelector("[data-cash-min-note]");
  if (minNote) {
    minNote.textContent = scenario.lowNote;
  }
  const staticDelay = containerEl.querySelector<HTMLElement>(
    "[data-cash-static-delay]"
  );
  if (staticDelay) {
    staticDelay.textContent = `${scenario.buttonLabel} (${scenario.receiptDateShort} receipt)`;
    staticDelay.hidden = true;
  }
  const receiptSr = containerEl.querySelector<HTMLElement>(
    "[data-cash-receipt-sr]"
  );
  if (receiptSr) {
    receiptSr.textContent = `OPEN-V receipt: ${scenario.receiptDateShort}.`;
    receiptSr.hidden = false;
  }
  const controls = containerEl.querySelector<HTMLElement>("[data-cash-controls]");
  if (controls) {
    controls.hidden = false;
  }
  const statusEl = containerEl.querySelector("[data-cash-status]");
  if (announce && statusEl) {
    statusEl.textContent = buildLumbridgeStatusText(delay);
  }
}

export interface LumbridgeDailyChartProps {
  containerEl: HTMLElement;
  animationDuration?: number;
}

export function LumbridgeDailyChart({
  containerEl,
  animationDuration = 750,
}: LumbridgeDailyChartProps) {
  const [delay, setDelay] = useState<DelayKey>(() =>
    readSelectedDelay(containerEl)
  );

  useEffect(() => {
    syncLumbridgeDom(containerEl, delay, false);
  }, [containerEl, delay]);

  useEffect(() => {
    const controls = containerEl.querySelector("[data-cash-controls]");
    if (!controls) {
      return undefined;
    }
    const onChange = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.tagName === "INPUT" && "value" in target) {
        const raw = String((target as { value: unknown }).value);
        if (isDelayKey(raw)) {
          setDelay(raw);
          syncLumbridgeDom(containerEl, raw, true);
        }
      }
    };
    controls.addEventListener("change", onChange);
    return () => {
      controls.removeEventListener("change", onChange);
    };
  }, [containerEl]);

  const dailyData = useMemo(() => buildLumbridgeDailyData(delay), [delay]);
  const dateLabels = useMemo(
    () => dailyData.map((point) => point.label),
    [dailyData]
  );

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="bklit-chart-host cash-chart__bklit"
        role="img"
        aria-label={buildLumbridgeStatusText(delay)}
      >
        <LineChart
          data={dailyData}
          margin={{ top: 20, right: 32, bottom: 44, left: 66 }}
          aspectRatio=""
          className="bklit-chart-surface"
          animationDuration={animationDuration}
          revealSignature="lumbridge-daily"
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
            dataKey="cash"
            fadeEdges={false}
            showHighlight={false}
            stroke="transparent"
            strokeWidth={0}
          />
          <ProfitLossLine
            curve={curveStepAfter}
            dataKey="cash"
            strokeWidth={2.5}
            positiveColor="var(--chart-positive)"
            negativeColor="var(--chart-negative)"
          />
          <XAxis numTicks={4} tickMode="data" labels={dateLabels} />
          <YAxis numTicks={5} formatValue={formatAudCompact} />
          <ChartTooltip
            showDatePill
            dateLabels={dateLabels}
            indicatorColor={(point) =>
              profitLossColor(Number(point.cash ?? 0))
            }
            rows={(point) => {
              const cash = Number(point.cash ?? 0);
              return [
                {
                  color: profitLossColor(cash),
                  label: "Daily closing cash",
                  value: formatAccountingAud(cash),
                },
              ];
            }}
          />
        </LineChart>
      </div>
    </MotionConfig>
  );
}

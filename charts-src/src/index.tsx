import "./styles/bklit-charts.css";
import { Component, type ReactNode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CalculatorChart } from "@/components/CalculatorChart";
import { LumbridgeComparisonChart } from "@/components/LumbridgeComparisonChart";
import { LumbridgeDailyChart } from "@/components/LumbridgeDailyChart";
import { RateChart } from "@/components/RateChart";
import { isDelayKey } from "@/lib/lumbridge";

export interface MountResult {
  mounted: number;
}

export interface ChartErrorBoundaryProps {
  onError?: () => void;
  children: ReactNode;
}

interface ChartErrorBoundaryState {
  hasError: boolean;
}

/** Catches render errors inside a chart island so the static fallback stays intact. */
export class ChartErrorBoundary extends Component<
  ChartErrorBoundaryProps,
  ChartErrorBoundaryState
> {
  override state: ChartErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChartErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch() {
    this.props.onError?.();
  }

  override render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

function ChartIsland({
  target,
  slot,
  children,
}: {
  target: HTMLElement;
  slot: HTMLElement;
  children: ReactNode;
}) {
  useEffect(() => {
    if (slot.childElementCount > 0) {
      target.setAttribute("data-bklit-mounted", "true");
    } else {
      target.removeAttribute("data-bklit-mounted");
    }
  }, [target, slot, children]);

  return (
    <ChartErrorBoundary onError={() => { target.removeAttribute("data-bklit-mounted"); }}>
      {children}
    </ChartErrorBoundary>
  );
}

const MOUNTED_ROOTS = new WeakMap<Element, Root>();

function resolveMountSlot(target: HTMLElement): HTMLElement {
  const existing = target.querySelector<HTMLElement>("[data-bklit-mount]");
  if (existing) {
    return existing;
  }
  const slot = target.ownerDocument.createElement("div");
  slot.className = "bklit-chart-mount";
  slot.setAttribute("data-bklit-mount", "");
  const figcaption = target.querySelector("figcaption");
  if (figcaption) {
    target.insertBefore(slot, figcaption);
  } else {
    target.appendChild(slot);
  }
  return slot;
}

function renderChartForTarget(target: HTMLElement) {
  const kind = target.dataset.bklitChart;
  if (kind === "lumbridge-daily") {
    return <LumbridgeDailyChart containerEl={target} />;
  }
  if (kind === "lumbridge-comparison") {
    const rawDelay = target.dataset.initialDelay ?? "45";
    const initialDelay = isDelayKey(rawDelay) ? rawDelay : "45";
    return <LumbridgeComparisonChart initialDelay={initialDelay} />;
  }
  if (kind === "rate") {
    return <RateChart figureEl={target} />;
  }
  if (kind === "calculator") {
    return <CalculatorChart figureEl={target} />;
  }
  return null;
}

export function mountBklitCharts(root: ParentNode = document): MountResult {
  const targets = root.querySelectorAll<HTMLElement>("[data-bklit-chart]");
  let mounted = 0;

  for (const target of targets) {
    const node = renderChartForTarget(target);
    if (!node) {
      continue;
    }
    const slot = resolveMountSlot(target);
    let reactRoot = MOUNTED_ROOTS.get(target);
    if (!reactRoot) {
      reactRoot = createRoot(slot);
      MOUNTED_ROOTS.set(target, reactRoot);
    }
    reactRoot.render(
      <ChartIsland target={target} slot={slot}>
        {node}
      </ChartIsland>
    );
    mounted += 1;
  }

  return { mounted };
}

export function unmountBklitCharts(root: ParentNode = document): void {
  for (const target of root.querySelectorAll<HTMLElement>("[data-bklit-chart]")) {
    const reactRoot = MOUNTED_ROOTS.get(target);
    if (reactRoot) {
      reactRoot.unmount();
      MOUNTED_ROOTS.delete(target);
      target.removeAttribute("data-bklit-mounted");
    }
  }
}

export { buildCalculatorChartModel } from "@/lib/calculatorSeries";
export {
  formatAccountingAud,
  formatAudCompact,
  formatAudPrecise,
  formatDayShort,
  formatPercent,
  formatTickerDate,
} from "@/lib/formatters";
export {
  buildLumbridgeComparisonData,
  buildLumbridgeDailyData,
  buildLumbridgeStatusText,
  countNegativeRuns,
  isDelayKey,
  LUMBRIDGE_BUFFER,
  LUMBRIDGE_SCENARIOS,
  stepValueAtDay,
} from "@/lib/lumbridge";
export { parseNumericCell, parsePeriodDate, parseRateTable } from "@/lib/parseRateTable";

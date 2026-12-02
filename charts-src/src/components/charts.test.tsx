import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChartErrorBoundary, mountBklitCharts, unmountBklitCharts } from "@/index";
import { CalculatorChart } from "./CalculatorChart";
import { LumbridgeComparisonChart } from "./LumbridgeComparisonChart";
import { LumbridgeDailyChart, syncLumbridgeDom } from "./LumbridgeDailyChart";
import { RateChart } from "./RateChart";

class MockResizeObserver {
  private cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
  }
  observe(target: Element) {
    this.cb(
      [
        {
          target,
          contentRect: { width: 640, height: 320 } as DOMRectReadOnly,
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      this
    );
  }
  unobserve() {}
  disconnect() {}
}

async function triggerChartHover(root: ParentNode, clientX = 250, clientY = 160) {
  const g = root.querySelector("svg > g");
  if (g) {
    fireEvent.mouseMove(g, { clientX, clientY });
  }
  const rect = root.querySelector("svg rect[fill='transparent']");
  if (rect) {
    fireEvent.mouseMove(rect, { clientX, clientY });
  }
  await new Promise((resolve) => setTimeout(resolve, 40));
}

describe("Bklit chart components", () => {
  beforeAll(() => {
    Object.defineProperty(SVGElement.prototype, "getTotalLength", {
      configurable: true,
      writable: true,
      value: () => 120,
    });
  });

  afterAll(() => {
    Reflect.deleteProperty(SVGElement.prototype, "getTotalLength");
  });

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    const origGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const real = origGetComputedStyle(el, pseudo);
      return new Proxy(real, {
        get(target, prop) {
          if (prop === "width") return "640px";
          if (prop === "height") return "320px";
          const val = Reflect.get(target, prop, target);
          return typeof val === "function" ? val.bind(target) : val;
        },
      });
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 640,
      bottom: 320,
      width: 640,
      height: 320,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("renders LumbridgeDailyChart, hovers tooltip, syncs radio changes and handles bare DOM", async () => {
    const bare = document.createElement("div");
    syncLumbridgeDom(bare, "45", false);
    const { unmount: unmountBare } = render(
      <LumbridgeDailyChart containerEl={bare} animationDuration={0} />
    );
    expect(bare.getAttribute("data-state")).toBe("alert");
    unmountBare();

    const host = document.createElement("div");
    host.innerHTML = `
      <span data-cash-min-value></span>
      <span data-cash-min-note></span>
      <span data-cash-static-delay></span>
      <span data-cash-receipt-sr hidden></span>
      <div data-cash-controls hidden>
        <input type="radio" name="d" value="0" />
        <input type="radio" name="d" value="45" checked />
        <input type="radio" name="d" value="invalid" />
      </div>
      <p data-cash-status></p>
    `;
    document.body.appendChild(host);
    const { container } = render(
      <LumbridgeDailyChart containerEl={host} animationDuration={0} />
    );
    expect(host.querySelector("[data-cash-min-value]")?.textContent).toBe("($25,160)");
    expect(screen.getByRole("img").querySelector("svg")).not.toBeNull();
    await triggerChartHover(container);
    await waitFor(() => {
      expect(container.textContent).toContain("Daily closing cash");
    });

    const r0 = host.querySelector<HTMLInputElement>('input[value="0"]')!;
    r0.checked = true;
    fireEvent.change(r0);
    expect(host.getAttribute("data-state")).toBe("ok");
    expect(host.querySelector("[data-cash-min-value]")?.textContent).toBe("$16,800");
    expect(host.querySelector("[data-cash-status]")?.textContent).toContain("0 days");

    const bad = host.querySelector<HTMLInputElement>('input[value="invalid"]')!;
    fireEvent.change(bad);
    expect(host.getAttribute("data-state")).toBe("ok");
  });

  it("renders LumbridgeComparisonChart, hovers tooltip and switches delay and granularity", async () => {
    const { container } = render(
      <LumbridgeComparisonChart initialDelay="45" animationDuration={0} />
    );
    expect(container.querySelector('[data-state="alert"]')).not.toBeNull();
    await triggerChartHover(container);
    await waitFor(() => {
      expect(container.textContent).toContain("0-day baseline");
    });
    fireEvent.click(screen.getByRole("button", { name: "0d" }));
    expect(container.querySelector('[data-state="ok"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Daily" }));
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("0 days");
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expect(screen.getByRole("button", { name: "Weekly" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("renders RateChart across bar, line, area, missing-table, and empty-table branches", async () => {
    const missingFig = document.createElement("figure");
    const { container: c0 } = render(
      <RateChart figureEl={missingFig} animationDuration={0} />
    );
    expect(c0.innerHTML).toBe("");

    const emptyFig = document.createElement("figure");
    const main = document.createElement("main");
    main.innerHTML = `
      <table><tbody><tr><th>Empty</th><td>None</td></tr></tbody></table>
      <table><tbody>
        <tr><th>2024-25</th><td>88</td></tr>
        <tr><th>2025-26</th><td>88</td></tr>
        <tr><th>2026-27</th><td>91</td></tr>
      </tbody></table>
      <table><tbody>
        <tr><th>2024-25</th><td>$69,674</td></tr>
        <tr><th>2025-26</th><td>$69,674</td></tr>
        <tr><th>2026-27</th><td>$69,883</td></tr>
      </tbody></table>
      <table><tbody>
        <tr><th>$0 to $18,200</th><td>Nil</td></tr>
        <tr><th>$18,201 to $45,000</th><td>15%</td></tr>
      </tbody></table>
    `;
    document.body.append(main);

    const { container: c1 } = render(<RateChart figureEl={emptyFig} animationDuration={0} />);
    expect(c1.innerHTML).toBe("");

    const barFig = document.createElement("figure");
    barFig.dataset.rateMode = "time-series";
    barFig.dataset.rateUnit = "cents";
    barFig.dataset.rateStyle = "bar";
    barFig.dataset.rateTableIndex = "1";
    barFig.dataset.rateSeriesLabel = "Cents/km";
    const { container: cBar } = render(<RateChart figureEl={barFig} animationDuration={0} />);
    expect(cBar.querySelector("svg")).not.toBeNull();
    await triggerChartHover(cBar, 260, 140);
    await waitFor(() => {
      expect(cBar.textContent).toContain("c/km");
    });

    const areaFig = document.createElement("figure");
    areaFig.dataset.rateMode = "time-series";
    areaFig.dataset.rateUnit = "aud";
    areaFig.dataset.rateStyle = "area";
    areaFig.dataset.rateTableIndex = "2";
    const { container: cArea } = render(<RateChart figureEl={areaFig} animationDuration={0} />);
    expect(cArea.querySelector("svg")).not.toBeNull();
    await triggerChartHover(cArea, 260, 140);
    await waitFor(() => {
      expect(cArea.textContent).toContain("$69,");
    });

    const lineFig = document.createElement("figure");
    lineFig.dataset.rateMode = "brackets";
    lineFig.dataset.rateUnit = "percent";
    lineFig.dataset.rateStyle = "line";
    lineFig.dataset.rateTableIndex = "3";
    const { container: cLine } = render(<RateChart figureEl={lineFig} animationDuration={0} />);
    expect(cLine.querySelector("svg")).not.toBeNull();
    await triggerChartHover(cLine, 260, 140);
    await waitFor(() => {
      expect(cLine.textContent).toContain("%");
    });
  });

  it("renders CalculatorChart for empty, pre-cached, area/line, preview, dirty, and result events", async () => {
    const noFormFig = document.createElement("figure");
    noFormFig.dataset.calculator = "missing";
    render(<CalculatorChart figureEl={noFormFig} animationDuration={0} />);
    expect(screen.getByRole("status").textContent).toContain("Enter values");

    const form = document.createElement("form") as HTMLFormElement & {
      __duguidLastChartDetail?: unknown;
    };
    form.dataset.calculator = "cash";
    form.__duguidLastChartDetail = {
      calculator: "cash",
      extra: {
        buffer: 500,
        dates: [
          { start: "2026-10-01", end: "2026-10-07" },
          { start: "2026-10-08", end: "2026-10-14" },
        ],
        rows: [
          { week: 1, opening: 100, receipts: 400, payments: 100, closing: 400 },
          { week: 2, opening: 400, receipts: 200, payments: 100, closing: 500 },
        ],
      },
    };
    document.body.appendChild(form);

    const fig = document.createElement("figure");
    fig.dataset.calculator = "cash";
    const { container } = render(
      <CalculatorChart figureEl={fig} animationDuration={0} />
    );
    expect(container.querySelector("svg")).not.toBeNull();
    await triggerChartHover(container);
    await waitFor(() => {
      expect(container.textContent).toContain("Closing cash");
    });

    fireEvent(form, new CustomEvent("duguid:calculator-dirty"));
    expect(container.querySelector(".bklit-chart-stale")).not.toBeNull();

    fireEvent(
      form,
      new CustomEvent("duguid:calculator-result", {
        detail: {
          calculator: "super-projection",
          extra: [
            { year: "2026-27", age: 31, balance: 50000, present: 48000, contributed: 8000, earnings: 2000, fees: 200 },
            { year: "2027-28", age: 32, balance: 60000, present: 55000, contributed: 16000, earnings: 4000, fees: 400 },
          ],
        },
      })
    );
    expect(container.querySelector(".bklit-chart-stale")).toBeNull();
    expect(screen.getByRole("img", { name: "Projected superannuation balance" })).not.toBeNull();
    await triggerChartHover(container);
    await waitFor(() => {
      expect(container.textContent).toContain("Future dollars");
    });

    fireEvent(
      form,
      new CustomEvent("duguid:calculator-result", {
        detail: {
          calculator: "tofa-accruals",
          result: {
            tables: {
              intervals: [
                ["1", "2026-07-01 to 2026-12-31", "$60,000.00", "−$0.25", "$0.00", "$60,829.25"],
                ["2", "2027-01-01 to 2027-06-30", "$60,829.25", "−$0.25", "$0.00", "$60,829.25"],
              ],
            },
          },
        },
      })
    );
    await triggerChartHover(container);
    await waitFor(() => {
      expect(container.textContent).toContain("($0.25)");
      expect(container.textContent).toContain("$60,829.25");
    });
  });

  it("mounts all registered chart targets via mountBklitCharts and skips unknown kinds", async () => {
    document.body.innerHTML = `
      <main>
        <div data-bklit-chart="lumbridge-daily">
          <div data-cash-min-value></div><div data-cash-min-note></div>
          <div data-cash-controls><input type="radio" name="d" value="45" checked /></div>
          <div data-bklit-mount></div>
        </div>
        <figure data-bklit-chart="lumbridge-comparison" data-initial-delay="bad"><figcaption>Cap</figcaption></figure>
        <figure data-bklit-chart="rate" data-rate-mode="time-series" data-rate-unit="percent" data-rate-style="area">
          <table><tbody><tr><th>2026-27</th><td>8.77%</td></tr></tbody></table>
        </figure>
        <form data-calculator="cash"></form>
        <figure data-bklit-chart="calculator" data-calculator="cash"></figure>
        <div data-bklit-chart="unknown-type"></div>
      </main>
    `;
    const first = mountBklitCharts();
    expect(first.mounted).toBe(4);
    const second = mountBklitCharts();
    expect(second.mounted).toBe(4);
    await waitFor(() => {
      expect(document.querySelectorAll('[data-bklit-mounted="true"]')).toHaveLength(4);
      expect(document.querySelectorAll("[data-bklit-mount] svg").length).toBeGreaterThanOrEqual(3);
      expect(document.querySelector('[data-bklit-chart="calculator"] [role="status"]')).not.toBeNull();
    });
    unmountBklitCharts();
    expect(document.querySelectorAll('[data-bklit-mounted="true"]')).toHaveLength(0);
  });

  it("keeps static fallback visible when a rate chart model is empty or throws inside ChartErrorBoundary", async () => {
    document.body.innerHTML = `
      <main>
        <table></table>
        <figure id="empty-rate" data-bklit-chart="rate" data-rate-mode="time-series" data-rate-table-index="0">
          <div data-chart-ssr>Fallback</div>
        </figure>
      </main>
    `;
    const emptyFig = document.getElementById("empty-rate")!;
    emptyFig.setAttribute("data-bklit-mounted", "true");
    mountBklitCharts();
    await waitFor(() => {
      expect(emptyFig.hasAttribute("data-bklit-mounted")).toBe(false);
    });
    unmountBklitCharts();

    document.body.innerHTML = `
      <main>
        <table id="bad-table"></table>
        <figure id="broken-rate" data-bklit-chart="rate" data-rate-table-index="0">
          <div data-chart-ssr>Fallback</div>
        </figure>
      </main>
    `;
    const badTable = document.getElementById("bad-table")!;
    Object.defineProperty(badTable, "tBodies", {
      get() {
        throw new Error("bad table");
      },
    });
    const brokenFig = document.getElementById("broken-rate")!;
    brokenFig.setAttribute("data-bklit-mounted", "true");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mountBklitCharts();
      await waitFor(() => {
        expect(brokenFig.hasAttribute("data-bklit-mounted")).toBe(false);
      });
      unmountBklitCharts();

      function Boom(): never {
        throw new Error("boom");
      }
      const { container } = render(
        <ChartErrorBoundary>
          <Boom />
        </ChartErrorBoundary>
      );
      expect(container.textContent).toBe("");
    } finally {
      errSpy.mockRestore();
    }
  });
});

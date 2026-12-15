import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChartErrorBoundary, mountBklitCharts, unmountBklitCharts } from "@/index";
import { CalculatorChart } from "./CalculatorChart";
import { parseRateTable, type RateChartPoint } from "@/lib/parseRateTable";
import { RateChart } from "./RateChart";

// The real parser, made replaceable so one test can hand RateChart points without figures.
vi.mock("@/lib/parseRateTable", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/parseRateTable")>();
  return { ...actual, parseRateTable: vi.fn(actual.parseRateTable) };
});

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

  it("reads a rate point without a value as nil and names a chart without labels", async () => {
    const main = document.createElement("main");
    main.innerHTML = "<table><tbody><tr><th>2026-27</th><td>88</td></tr></tbody></table>";
    document.body.append(main);
    const fig = document.createElement("figure");
    fig.dataset.rateUnit = "cents";
    fig.dataset.rateStyle = "line";
    const at = (year: number) => new Date(Date.UTC(year, 6, 1));

    vi.mocked(parseRateTable).mockReturnValueOnce([
      { date: at(2025), label: "2025-26" },
      { date: at(2026), label: "2026-27" },
    ] as RateChartPoint[]);
    const { container } = render(<RateChart figureEl={fig} animationDuration={0} />);
    await triggerChartHover(container, 600, 140);
    await waitFor(() => {
      expect(container.textContent).toContain("Rate0c/km");
    });
    cleanup();

    vi.mocked(parseRateTable).mockReturnValueOnce([{ date: at(2025), value: 88 }, { date: at(2026), value: 91 }] as RateChartPoint[]);
    const { container: unlabelled } = render(<RateChart figureEl={fig} animationDuration={0} />);
    expect(unlabelled.querySelector("[role='img']")?.getAttribute("aria-label")).toBe("Rate. First 88c/km. Last 91c/km.");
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
            { age: 31, balance: 50000, present: 48000 },
            { age: 32, balance: 60000, present: 55000 },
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

  it("draws a step chart, ignores an event without a detail and clears malformed or invalid results", async () => {
    const { container: blank } = render(
      <CalculatorChart figureEl={document.createElement("figure")} animationDuration={0} />
    );
    expect(blank.textContent).toContain("Enter values");

    const form = document.createElement("form");
    form.dataset.calculator = "payday-cashflow";
    document.body.appendChild(form);
    const fig = document.createElement("figure");
    fig.dataset.calculator = "payday-cashflow";
    const { container } = render(<CalculatorChart figureEl={fig} animationDuration={0} />);
    const payday = (due: string, ahead: number) => ({ payday: due, due, sg: 1200, daysEarlier: 21, ahead });
    fireEvent(
      form,
      new CustomEvent("duguid:calculator-result", {
        detail: { calculator: "payday-cashflow", extra: { paydays: [payday("2026-07-28", 1200), payday("2026-08-28", 2400)] } },
      })
    );
    expect(screen.getByRole("img", { name: "Payday Super extra working capital" })).not.toBeNull();
    fireEvent(form, new CustomEvent("duguid:calculator-preview"));
    expect(screen.getByRole("img", { name: "Payday Super extra working capital" })).not.toBeNull();

    fireEvent(
      form,
      new CustomEvent("duguid:calculator-result", {
        detail: { calculator: "super-projection", extra: [{ age: 31, balance: 50000 }, { age: 32, balance: 60000 }] },
      })
    );
    expect(container.querySelector("[role=img]")).toBeNull();
    fireEvent(form, new CustomEvent("duguid:calculator-result", {
      detail: { calculator: "super-projection", extra: [{ age: 31, balance: 50000, present: 48000 }] },
    }));
    expect(container.querySelector("details")?.textContent).toContain("Age 31");
    fireEvent(form, new CustomEvent("duguid:calculator-invalid"));
    expect(container.querySelector("[role=img]")).toBeNull();
  });

  it("mounts all registered chart targets via mountBklitCharts and skips unknown kinds", async () => {
    document.body.innerHTML = `
      <main>
        <figure data-bklit-chart="rate" data-rate-mode="time-series" data-rate-unit="percent" data-rate-style="area">
          <table><tbody><tr><th>2026-27</th><td>8.77%</td></tr></tbody></table>
        </figure>
        <form data-calculator="cash"></form>
        <figure data-bklit-chart="calculator" data-calculator="cash"><figcaption>Cap</figcaption></figure>
        <div data-bklit-chart="unknown-type"></div>
      </main>
    `;
    const first = mountBklitCharts();
    expect(first.mounted).toBe(2);
    const second = mountBklitCharts();
    expect(second.mounted).toBe(2);
    await waitFor(() => {
      expect(document.querySelectorAll('[data-bklit-mounted="true"]')).toHaveLength(2);
      expect(document.querySelectorAll("[data-bklit-mount] svg").length).toBeGreaterThanOrEqual(1);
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

  it("plots each rate table's own figures on a fitted axis, without the in-force marker", () => {
    document.body.innerHTML = `
      <main>
        <table><tbody>
          <tr><th scope="row">2026-27 <span class="rate-current">In force today</span></th><td>$69,883</td></tr>
          <tr><th scope="row">2019-20</th><td>$57,581</td></tr>
          <tr><th scope="row">2020-21</th><td>$59,136</td></tr>
        </tbody></table>
        <table><tbody>
          <tr><th>$0 to $18,200</th><td>Nil</td></tr>
          <tr><th>$18,201 to $45,000</th><td>15%</td></tr>
          <tr><th>$190,001 and over</th><td>45%</td></tr>
        </tbody></table>
        <table><tbody>
          <tr><th>October to December 2026</th><td>11.51%</td></tr>
          <tr><th>July to September 2026</th><td>11.43%</td></tr>
        </tbody></table>
      </main>`;
    const draw = (data: Record<string, string>) => {
      const fig = document.createElement("figure");
      Object.assign(fig.dataset, data);
      return render(<RateChart figureEl={fig} animationDuration={0} />).container;
    };
    const leaves = (root: ParentNode) => [...root.querySelectorAll("*")].filter((el) => !el.children.length).map((el) => el.textContent ?? "");
    const topTick = (root: ParentNode, unit: RegExp, scale: number) =>
      Math.max(...leaves(root).map((text) => unit.exec(text)).filter((m) => m).map((m) => Number(m![1]) * scale));

    const area = draw({ rateStyle: "area", rateUnit: "aud", rateTableIndex: "0" });
    expect(area.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("Rate. First 2019-20 $57,581. Last 2026-27 $69,883.");
    expect(area.textContent).not.toContain("In force today");
    expect(area.textContent).toMatch(/2019-20.*2020-21.*2026-27/);
    expect(topTick(area, /^\$(\d+)k$/, 1000)).toBeGreaterThanOrEqual(69883);

    const steps = draw({ rateMode: "brackets", rateStyle: "line", rateTableIndex: "1" });
    expect(steps.textContent).toContain("$190,001+");
    expect(leaves(steps)).not.toContain("$190,001");
    expect(steps.textContent).not.toContain("256,501");

    const quarters = draw({ rateStyle: "area", rateTableIndex: "2" });
    expect(quarters.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("Rate. First Jul to Sep 2026 11.43%. Last Oct to Dec 2026 11.51%.");
    expect(topTick(quarters, /^(\d+)%$/, 1)).toBeLessThan(20);
  });
});

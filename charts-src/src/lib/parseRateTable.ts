export type RateChartMode = "time-series" | "brackets";
export type RateUnit = "percent" | "aud" | "cents";

export interface RateChartConfig {
  mode: RateChartMode;
  unit: RateUnit;
  tableIndex?: number;
  valueColumn?: number;
  labelColumn?: number;
  seriesLabel?: string;
}

export interface RateChartPoint {
  date: Date;
  label: string;
  rawPeriod: string;
  value: number;
  [key: string]: unknown;
}

const QUARTER_START_MONTH: Readonly<Record<string, number>> = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

export function parseNumericCell(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || /^nil$/i.test(trimmed)) {
    return 0;
  }
  const parenNeg = /^\(.*\)$/.test(trimmed);
  const cleaned = trimmed.replace(/\u2212/g, "-").replace(/[$,%\s,]/g, "").replace(/[()]/g, "");
  const match = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!match) {
    return null;
  }
  const value = Number(match[0]);
  return Number.isFinite(value) ? (parenNeg ? -value : value) : null;
}

export function parsePeriodDate(raw: string, fallbackIndex: number): { date: Date; shortLabel: string } {
  const clean = raw.replace(/\s+/g, " ").trim();

  // "2026-27"
  const fyMatch = clean.match(/^(\d{4})[–-](\d{2})$/);
  if (fyMatch) {
    const startYear = Number(fyMatch[1]);
    return {
      date: new Date(Date.UTC(startYear, 6, 1)),
      shortLabel: `${fyMatch[1]}-${fyMatch[2]}`,
    };
  }

  // "1 July 2025 onwards" / "1 July 2024 to 30 June 2025" / "1 July 2002 to 30 June 2013"
  const fullDateMatch = clean.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s+to\s+\d{1,2}\s+[A-Za-z]+\s+(\d{4})|\s+(onwards))?/i);
  if (fullDateMatch) {
    const month = QUARTER_START_MONTH[fullDateMatch[2].toLowerCase()] ?? 6;
    const year = Number(fullDateMatch[3]);
    const day = Number(fullDateMatch[1]);
    let shortLabel: string;
    if (fullDateMatch[5]) {
      shortLabel = `${year}+`;
    } else if (fullDateMatch[4]) {
      const endYear = Number(fullDateMatch[4]);
      shortLabel = `${year}-${String(endYear % 100).padStart(2, "0")}`;
    } else {
      shortLabel = `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
    }
    return {
      date: new Date(Date.UTC(year, month, day)),
      shortLabel,
    };
  }

  // "October to December 2026"
  const quarterMatch = clean.match(/^([A-Za-z]+)\s+to\s+([A-Za-z]+)\s+(\d{4})$/);
  if (quarterMatch) {
    const startMonth = QUARTER_START_MONTH[quarterMatch[1].toLowerCase()] ?? 0;
    const year = Number(quarterMatch[3]);
    return {
      date: new Date(Date.UTC(year, startMonth, 1)),
      shortLabel: `${quarterMatch[1].slice(0, 3)} to ${quarterMatch[2].slice(0, 3)} ${year}`,
    };
  }

  return {
    date: new Date(Date.UTC(2020 + fallbackIndex, 6, 1)),
    shortLabel: clean,
  };
}

function parseUnitNumber(text: string, unit: "%" | "c"): number | null {
  const lower = text.toLowerCase();
  let searchFrom = 0;
  while (searchFrom < lower.length) {
    const idx = lower.indexOf(unit, searchFrom);
    if (idx < 0) {
      return null;
    }
    const after = lower.charAt(idx + 1);
    if (unit === "c" && after !== "" && /[a-z0-9_]/.test(after)) {
      searchFrom = idx + 1;
      continue;
    }
    let pos = idx - 1;
    while (pos >= 0 && /\s/.test(lower.charAt(pos))) {
      pos -= 1;
    }
    const end = pos + 1;
    while (pos >= 0 && /[\d.]/.test(lower.charAt(pos))) {
      pos -= 1;
    }
    const numStr = text.slice(pos + 1, end);
    if (/^\d+(?:\.\d+)?$/.test(numStr)) {
      return Number(numStr);
    }
    searchFrom = idx + 1;
  }
  return null;
}

function extractBracketRate(text: string): number | null {
  const trimmed = text.trim();
  if (/^nil$/i.test(trimmed)) {
    return 0;
  }
  const pct = parseUnitNumber(trimmed, "%");
  if (pct !== null) {
    return pct;
  }
  return parseUnitNumber(trimmed, "c");
}

function parseBracketRowBounds(rawRange: string): { lower: number; upper: number | null } | null {
  const matches = [...rawRange.matchAll(/\$?([\d,]+(?:\.\d+)?)/g)].map((m) =>
    Number(m[1].replace(/,/g, ""))
  );
  if (matches.length === 0) {
    return null;
  }
  const lower = matches[0];
  const upper = matches.length >= 2 ? matches[1] : null;
  return { lower, upper };
}

/** A cell's text without the 'In force today' marker the page script adds to a row header. */
function cellText(cell: Element | undefined): string {
  const copy = cell?.cloneNode(true) as Element | undefined;
  copy?.querySelector(".rate-current")?.remove();
  return copy?.textContent ?? "";
}

export function parseRateTable(
  table: HTMLTableElement,
  config: RateChartConfig
): RateChartPoint[] {
  const body = table.tBodies[0];
  if (!body) {
    return [];
  }
  const rows = Array.from(body.rows);
  const labelCol = config.labelColumn ?? 0;
  const valueCol = config.valueColumn ?? 1;

  if (config.mode === "brackets") {
    const points: RateChartPoint[] = [];
    const originMs = Date.UTC(2026, 6, 1);
    const parsedRows = rows
      .map((row) => {
        const labelText = cellText(row.cells[labelCol]);
        const rateText = row.cells[valueCol]?.textContent ?? "";
        const bounds = parseBracketRowBounds(labelText);
        const rate = extractBracketRate(rateText);
        if (!bounds || rate === null) {
          return null;
        }
        return { labelText: labelText.trim(), bounds, rate };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    parsedRows.forEach((item, idx) => {
      const startIncome = item.bounds.lower;
      const label = `$${startIncome.toLocaleString("en-AU")}`;
      points.push({
        date: new Date(originMs + startIncome),
        label,
        rawPeriod: item.labelText,
        value: item.rate,
        income: startIncome,
      });
      if (idx === parsedRows.length - 1) {
        const tailIncome = Math.round(startIncome * 1.35);
        points.push({
          date: new Date(originMs + tailIncome),
          label: `$${startIncome.toLocaleString("en-AU")}+`,
          rawPeriod: item.labelText,
          value: item.rate,
          income: tailIncome,
        });
      }
    });
    return points;
  }

  const points: RateChartPoint[] = [];
  rows.forEach((row, index) => {
    const periodCell = cellText(row.cells[labelCol]);
    const valueCell = row.cells[valueCol]?.textContent ?? "";
    const value = parseNumericCell(valueCell);
    if (value === null) {
      return;
    }
    const { date, shortLabel } = parsePeriodDate(periodCell, index);
    points.push({
      date,
      label: shortLabel,
      rawPeriod: periodCell.replace(/\s+/g, " ").trim(),
      value,
    });
  });

  points.sort((a, b) => a.date.getTime() - b.date.getTime());
  return points;
}

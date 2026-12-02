const wholeAudFormatter = new Intl.NumberFormat("en-AU", {
  maximumFractionDigits: 0,
});

const centsAudFormatter = new Intl.NumberFormat("en-AU", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatAccountingAud(value: number): string {
  const rounded = Math.round(value);
  if (rounded < 0) {
    return `($${wholeAudFormatter.format(Math.abs(rounded))})`;
  }
  return `$${wholeAudFormatter.format(rounded)}`;
}

export function formatAudPrecise(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const abs = Math.abs(rounded);
  const fmt = Number.isInteger(abs)
    ? wholeAudFormatter.format(abs)
    : centsAudFormatter.format(abs);
  return rounded < 0 ? `($${fmt})` : `$${fmt}`;
}

export function formatAudCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0;
  let core: string;
  if (abs >= 1_000_000) {
    core = `$${Number((abs / 1_000_000).toFixed(1))}M`;
  } else if (abs >= 1_000) {
    core = `$${Number((abs / 1_000).toFixed(1))}k`;
  } else {
    core = `$${wholeAudFormatter.format(Math.round(abs))}`;
  }
  return sign ? `(${core})` : core;
}

export function formatPercent(value: number, decimals?: number): string {
  const formatted =
    decimals === undefined ? String(Number(value.toFixed(2))) : value.toFixed(decimals);
  return `${formatted}%`;
}

export function formatDayShort(date: Date): string {
  const day = date.getUTCDate();
  const month = MONTH_SHORT[date.getUTCMonth()];
  return `${day} ${month}`;
}

export function formatTickerDate(date: Date): string {
  const month = MONTH_SHORT[date.getUTCMonth()];
  const day = date.getUTCDate();
  return `${month} ${day}`;
}

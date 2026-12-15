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
  const rounded = Math.round(value) || 0;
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
  const units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "k"]] as const;
  for (const [scale, suffix] of units) {
    if (abs >= scale - (scale === 1e3 ? 0.5 : scale / 20000)) {
      const amount = `$${Number((abs / scale).toFixed(1))}${suffix}`;
      return value < 0 ? `(${amount})` : amount;
    }
  }
  return formatAccountingAud(value);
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

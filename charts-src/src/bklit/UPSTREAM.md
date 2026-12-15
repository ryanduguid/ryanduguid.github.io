# Upstream Bklit UI Charts

- **Source repository**: `https://github.com/bklit/bklit-ui` (`packages/ui/src/charts/` and `packages/ui/src/lib/utils.ts`)
- **Licence**: MIT (see `LICENSE` in this directory)
- **Pinned commit**: `76299da6981e2494836be5ce842720a7fb057891`
- **Local patches applied** (minimal strict-CSP compatibility and standalone build adjustments):
  1. `tooltip/date-ticker.tsx` and `tooltip/index.ts`: removed `./liquid-glass` import and `GlassSurface`; `DateTickerSurface` always renders `SolidSurface` so no `data:image/svg+xml` URL or `backdrop-filter` is injected under `img-src 'self'`.
  2. `chart-crosshair.tsx`, `bar-y-axis.tsx`, `profit-loss-line.tsx` and `profit-loss-legend-hover.tsx`: removed, as nothing in the site's charts imports them.
  3. `chart-loading-label.tsx`: replaced `../shimmering-text` import with a plain `<span>` element.
  4. Unused upstream chart modules outside the site's chart primitives (`candlestick*`, `choropleth*`, `sankey*`, `scatter*`, `sunburst*`, `composed-chart`, `chart-legend`, `profit-loss-legend`, `chart-stat-flow`, loading skeletons and trend lines) were excluded.
  5. `bar-x-axis.tsx`: when labels are skipped, the skipping counts back from the newest bar, so the newest bar always keeps its label.
  6. The site keeps `band-config.ts`, `pattern-area.tsx`, `pattern-preset.tsx` and `pattern-tile.tsx` because the chart components use them.
  7. The local `../lib/utils.ts` implements `cn()` with `clsx` alone.

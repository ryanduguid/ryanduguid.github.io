export function resolveChartTargets(root) {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return [];
  }
  return Array.from(root.querySelectorAll('[data-bklit-chart]'));
}

export function createLoaderState(importer) {
  let pending = null;
  let loadedModule = null;

  return {
    async loadAndMount(root, shouldMount = () => true) {
      if (!loadedModule) {
        if (!pending) {
          pending = Promise.resolve()
            .then(() => importer())
            .then((mod) => {
              loadedModule = mod;
              return mod;
            })
            .catch((err) => {
              pending = null;
              throw err;
            });
        }
        await pending;
      }
      if (shouldMount() && loadedModule && typeof loadedModule.mountBklitCharts === 'function') {
        return loadedModule.mountBklitCharts(root);
      }
      return { mounted: 0 };
    },
  };
}

export function resolveBundleUrl(moduleUrl = import.meta.url) {
  if (typeof moduleUrl !== 'string') {
    return './bklit-charts.mjs';
  }
  const queryAt = moduleUrl.indexOf('?');
  return queryAt >= 0 ? `./bklit-charts.mjs${moduleUrl.slice(queryAt)}` : './bklit-charts.mjs';
}

export function initBklitLoader(options = {}) {
  const doc = options.document ?? (typeof document !== 'undefined' ? document : null);
  const win = options.window ?? (typeof window !== 'undefined' ? window : null);
  const importer = options.importer ?? (() => import(resolveBundleUrl())); // eslint-disable-line no-unsanitized/method -- the URL is this module's own location with its version query
  if (!doc) {
    return () => { /* nothing was started, so there is nothing to undo */ };
  }

  const targets = resolveChartTargets(doc);
  if (targets.length === 0) {
    return () => { /* nothing was started, so there is nothing to undo */ };
  }

  const state = createLoaderState(importer);
  let observer = null;
  let idleHandle = null;
  let timerHandle = null;
  let destroyed = false;

  const cleanup = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (observer && typeof observer.disconnect === 'function') {
      observer.disconnect();
    }
    if (idleHandle !== null && win && typeof win.cancelIdleCallback === 'function') {
      win.cancelIdleCallback(idleHandle);
    }
    if (timerHandle !== null && win && typeof win.clearTimeout === 'function') {
      win.clearTimeout(timerHandle);
    }
    doc.removeEventListener('pointerdown', onInteract, true);
    doc.removeEventListener('pointerover', onInteract, true);
    doc.removeEventListener('focusin', onInteract, true);
    doc.removeEventListener('change', onInteract, true);
    doc.removeEventListener('submit', onInteract, true);
  };

  let activeMount = null;

  const triggerMount = () => {
    if (destroyed) {
      return Promise.resolve({ mounted: 0 });
    }
    if (activeMount) {
      return activeMount;
    }
    activeMount = state
      .loadAndMount(doc, () => !destroyed)
      .then((result) => {
        if (result && result.mounted > 0) {
          cleanup();
        }
        return result;
      })
      .catch(() => {
        for (const target of targets) {
          const status = target.querySelector?.('[data-chart-ssr]');
          if (status) status.textContent = 'The chart could not load. The figures remain available on this page.';
        }
        // A failed import retries on a deliberate gesture, never on every hover.
        doc.removeEventListener('pointerover', onInteract, true);
        return { mounted: 0 };
      })
      .finally(() => {
        activeMount = null;
      });
    return activeMount;
  };

  function onInteract(event) {
    const el = event && event.target && typeof event.target.closest === 'function' ? event.target : null;
    if (!el) {
      return;
    }
    if (el.closest('[data-bklit-chart], form[data-calculator]')) {
      void triggerMount();
    }
  }

  doc.addEventListener('pointerdown', onInteract, { capture: true, passive: true });
  doc.addEventListener('pointerover', onInteract, { capture: true, passive: true });
  doc.addEventListener('focusin', onInteract, { capture: true, passive: true });
  doc.addEventListener('change', onInteract, { capture: true, passive: true });
  doc.addEventListener('submit', onInteract, { capture: true, passive: true });

  const scheduleIdle = () => {
    if (win && typeof win.requestIdleCallback === 'function') {
      idleHandle = win.requestIdleCallback(() => {
        void triggerMount();
      }, { timeout: 2000 });
    } else if (win && typeof win.setTimeout === 'function') {
      timerHandle = win.setTimeout(() => {
        void triggerMount();
      }, 120);
    } else {
      void triggerMount();
    }
  };

  if (win && typeof win.IntersectionObserver === 'function') {
    observer = new win.IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          scheduleIdle();
        }
      },
      { rootMargin: '0px' },
    );
    for (const target of targets) {
      const ssrTarget = typeof target.querySelector === 'function' ? target.querySelector('[data-chart-ssr]') : null;
      observer.observe(ssrTarget || target);
    }
  } else {
    scheduleIdle();
  }

  return cleanup;
}

export function bootstrapBklitLoader(doc = typeof document === 'undefined' ? null : document) {
  if (!doc) {
    return () => { /* nothing was started, so there is nothing to undo */ };
  }
  if (doc.readyState === 'loading') {
    let stop = null;
    const onReady = () => {
      stop = initBklitLoader({ document: doc });
    };
    doc.addEventListener('DOMContentLoaded', onReady, { once: true });
    return () => {
      doc.removeEventListener('DOMContentLoaded', onReady);
      if (stop) {
        stop();
      }
    };
  }
  return initBklitLoader({ document: doc });
}

bootstrapBklitLoader();

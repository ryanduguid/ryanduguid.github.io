import assert from 'node:assert/strict';
import test from 'node:test';

const {
  bootstrapBklitLoader,
  createLoaderState,
  initBklitLoader,
  resolveBundleUrl,
  resolveChartTargets,
} = await import('../assets/charts/loader.mjs');

test('resolveBundleUrl propagates cache-busting query string safely', () => {
  assert.equal(resolveBundleUrl(null), './bklit-charts.mjs');
  assert.equal(resolveBundleUrl('https://duguid.com.au/assets/charts/loader.mjs'), './bklit-charts.mjs');
  assert.equal(
    resolveBundleUrl('https://duguid.com.au/assets/charts/loader.mjs?v=20261202a'),
    './bklit-charts.mjs?v=20261202a',
  );
});

test('resolveChartTargets returns elements or empty array', () => {
  assert.deepEqual(resolveChartTargets(null), []);
  assert.deepEqual(resolveChartTargets({}), []);
  const el = { id: 'c1' };
  assert.deepEqual(
    resolveChartTargets({
      querySelectorAll: (sel) => {
        assert.equal(sel, '[data-bklit-chart]');
        return [el];
      },
    }),
    [el],
  );
});

test('createLoaderState loads module once, caches it and resets pending on error', async () => {
  let calls = 0;
  let mountedDoc = null;
  const loader = createLoaderState(async () => {
    calls += 1;
    if (calls === 1) {
      throw new Error('transient');
    }
    return {
      mountBklitCharts(root) {
        mountedDoc = root;
        return { mounted: 2 };
      },
    };
  });

  await assert.rejects(() => loader.loadAndMount({ id: 'd1' }), /transient/);
  const first = await loader.loadAndMount({ id: 'd2' });
  const second = await loader.loadAndMount({ id: 'd3' });

  assert.equal(calls, 2);
  assert.deepEqual(first, { mounted: 2 });
  assert.deepEqual(second, { mounted: 2 });
  assert.deepEqual(mountedDoc, { id: 'd3' });
});

test('createLoaderState returns 0 when bundle lacks mountBklitCharts', async () => {
  const loader = createLoaderState(async () => ({}));
  const res = await loader.loadAndMount({});
  assert.deepEqual(res, { mounted: 0 });
});

function createFakeEnv({ withObserver = true, withIdle = true, withTimer = true } = {}) {
  const listeners = new Map();
  let targets = [{ id: 'chart-1' }];
  let disconnected = false;
  let observerCb = null;
  let observerOpts = null;
  const observedTargets = [];
  const cancelledIdle = [];
  const clearedTimers = [];

  const doc = {
    querySelectorAll: () => targets,
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) {
        listeners.delete(type);
      }
    },
    setTargets(next) {
      targets = next;
    },
  };

  class FakeObserver {
    constructor(cb, opts) {
      observerCb = cb;
      observerOpts = opts;
    }
    observe(el) {
      observedTargets.push(el);
    }
    disconnect() {
      disconnected = true;
    }
  }

  const win = {
    ...(withObserver ? { IntersectionObserver: FakeObserver } : {}),
    ...(withIdle
      ? {
          requestIdleCallback(cb) {
            cb();
            return 7;
          },
          cancelIdleCallback(id) {
            cancelledIdle.push(id);
          },
        }
      : {}),
    ...(withTimer
      ? {
          setTimeout(cb) {
            cb();
            return 9;
          },
          clearTimeout(id) {
            clearedTimers.push(id);
          },
        }
      : {}),
  };

  return {
    doc,
    win,
    listeners,
    triggerObserve: (intersecting) => observerCb?.([{ isIntersecting: intersecting }]),
    isDisconnected: () => disconnected,
    getObserverOpts: () => observerOpts,
    observedTargets,
    cancelledIdle,
    clearedTimers,
  };
}

test('initBklitLoader handles missing document and empty chart targets', () => {
  const stopMissing = initBklitLoader({ document: null });
  assert.equal(typeof stopMissing, 'function');
  stopMissing();
  const env = createFakeEnv();
  env.doc.setTargets([]);
  const stop = initBklitLoader({ document: env.doc, window: env.win });
  stop();
  assert.equal(env.listeners.size, 0);
});

test('initBklitLoader cleans up automatically after interaction mount and skips subsequent triggers', async () => {
  const env = createFakeEnv();
  let mounts = 0;
  let nextMounted = 0;
  const stop = initBklitLoader({
    document: env.doc,
    window: env.win,
    importer: async () => ({
      mountBklitCharts() {
        mounts += 1;
        return { mounted: nextMounted };
      },
    }),
  });

  // Unmatched target ignored
  env.listeners.get('pointerdown')({ target: null });
  env.listeners.get('pointerdown')({ target: { closest: () => null } });
  // A calculator's fields do not load its chart
  env.listeners.get('pointerdown')({ target: { closest: (selector) => (selector.includes('form') ? {} : null) } });
  // Non-intersecting entry does not mount yet
  env.triggerObserve(false);
  assert.equal(mounts, 0);

  // mounted: 0 keeps listeners attached so a later trigger can mount
  env.listeners.get('pointerdown')({ target: { closest: () => ({}) } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mounts, 1);
  assert.equal(env.listeners.size, 5);

  // mounted > 0 disconnects observer and removes all capture listeners
  nextMounted = 1;
  env.listeners.get('pointerdown')({ target: { closest: () => ({}) } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mounts, 2);
  assert.equal(env.isDisconnected(), true);
  assert.equal(env.listeners.size, 0);

  // Triggering after automatic cleanup returns 0
  env.triggerObserve(true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mounts, 2);
  stop();
});

test('initBklitLoader loads on IntersectionObserver + idle and cancels pending idle on cleanup', async () => {
  const env = createFakeEnv();
  const ssrChild = { id: 'ssr-1' };
  const targetWithSsr = { querySelector: (sel) => (sel === '[data-chart-ssr]' ? ssrChild : null) };
  const targetWithoutSsr = { id: 'no-ssr', querySelector: () => null };
  const targetBare = { id: 'bare' };
  env.doc.setTargets([targetWithSsr, targetWithoutSsr, targetBare]);

  let mounts = 0;
  const stop = initBklitLoader({
    document: env.doc,
    window: env.win,
    importer: async () => ({
      mountBklitCharts() {
        mounts += 1;
        return { mounted: 1 };
      },
    }),
  });

  assert.deepEqual(env.getObserverOpts(), { rootMargin: '0px' });
  assert.deepEqual(env.observedTargets, [ssrChild, targetWithoutSsr, targetBare]);

  env.triggerObserve(true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mounts, 1);
  assert.equal(env.isDisconnected(), true);
  assert.equal(env.listeners.size, 0);

  stop();
  assert.deepEqual(env.cancelledIdle, [7]);
});

test('initBklitLoader falls back to setTimeout and synchronous mount when idle/observer unavailable', async () => {
  const envTimer = createFakeEnv({ withObserver: false, withIdle: false, withTimer: true });
  let mounts = 0;
  const stopTimer = initBklitLoader({
    document: envTimer.doc,
    window: envTimer.win,
    importer: async () => {
      mounts += 1;
      throw new Error('offline');
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mounts, 1);
  stopTimer();
  assert.deepEqual(envTimer.clearedTimers, [9]);

  const envSync = createFakeEnv({ withObserver: false, withIdle: false, withTimer: false });
  let syncMounts = 0;
  const stopSync = initBklitLoader({
    document: envSync.doc,
    window: envSync.win,
    importer: async () => ({
      mountBklitCharts() {
        syncMounts += 1;
        return { mounted: 1 };
      },
    }),
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(syncMounts, 1);
  stopSync();
});

test('initBklitLoader skips mounting if cleaned up while importer is in flight', async () => {
  const env = createFakeEnv({ withObserver: false, withIdle: false, withTimer: false });
  let resolveImport = null;
  let mountCalled = 0;
  let stopLoading = null;
  // Delay importer until after synchronous cleanup runs.
  const importerPromise = new Promise((resolve) => {
    resolveImport = resolve;
  });
  stopLoading = initBklitLoader({
    document: env.doc,
    window: env.win,
    importer: () => importerPromise,
  });
  assert.equal(typeof stopLoading, 'function');
  stopLoading();
  resolveImport({
    mountBklitCharts() {
      mountCalled += 1;
      return { mounted: 1 };
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mountCalled, 0);
});

test('bootstrapBklitLoader handles null, loading DOMContentLoaded and complete documents', () => {
  const noop = bootstrapBklitLoader(null);
  assert.equal(typeof noop, 'function');
  noop();

  const makeLoadingDoc = (targets) => {
    const listeners = new Map();
    const removed = [];
    let queries = 0;
    return {
      listeners,
      removed,
      get queries() {
        return queries;
      },
      doc: {
        readyState: 'loading',
        addEventListener(type, fn, opts) {
          if (type === 'DOMContentLoaded') {
            assert.deepEqual(opts, { once: true });
          }
          listeners.set(type, fn);
        },
        removeEventListener(type, fn) {
          removed.push(type);
          if (listeners.get(type) === fn) {
            listeners.delete(type);
          }
        },
        querySelectorAll() {
          queries += 1;
          return targets;
        },
      },
    };
  };

  const beforeReady = makeLoadingDoc([]);
  const stopBefore = bootstrapBklitLoader(beforeReady.doc);
  stopBefore();
  assert.deepEqual(beforeReady.removed, ['DOMContentLoaded']);
  assert.equal(beforeReady.queries, 0);

  const afterReady = makeLoadingDoc([{ id: 'delayed-chart' }]);
  const stopAfter = bootstrapBklitLoader(afterReady.doc);
  const onReady = afterReady.listeners.get('DOMContentLoaded');
  assert.equal(typeof onReady, 'function');
  onReady();
  assert.equal(afterReady.queries, 1);
  assert.equal(afterReady.listeners.has('pointerdown'), true);
  stopAfter();
  assert.equal(afterReady.listeners.has('pointerdown'), false);

  let readyQueries = 0;
  const readyDoc = {
    readyState: 'complete',
    querySelectorAll() {
      readyQueries += 1;
      return [];
    },
  };
  const stopReady = bootstrapBklitLoader(readyDoc);
  assert.equal(readyQueries, 1);
  assert.equal(typeof stopReady, 'function');
  stopReady();
});

test('initBklitLoader and bootstrapBklitLoader use global defaults when options are omitted', async () => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let targetCalls = 0;
  let globalTargets = [];
  const noop = () => { /* a listener the test never needs to run */ };
  const fakeGlobalDoc = {
    readyState: 'complete',
    addEventListener: noop,
    removeEventListener: noop,
    querySelectorAll() {
      targetCalls += 1;
      return globalTargets;
    },
  };
  Object.defineProperty(globalThis, 'document', { value: fakeGlobalDoc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true });
  try {
    const stopBoot = bootstrapBklitLoader();
    assert.equal(targetCalls, 1);
    stopBoot();

    globalTargets = [{ dataset: {} }];
    const stopInit = initBklitLoader();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(targetCalls >= 2, true);
    stopInit();
  } finally {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
    else delete globalThis.window;
  }
});

test('initBklitLoader shares one in-flight mount across concurrent interactions and retries after failure', async () => {
  const env = createFakeEnv({ withObserver: false, withIdle: false, withTimer: false });
  let resolveImport = null;
  let importCalls = 0;
  let mountCalls = 0;
  let shouldReject = true;
  const stop = initBklitLoader({
    document: env.doc,
    window: env.win,
    importer: () => {
      importCalls += 1;
      if (shouldReject) {
        shouldReject = false;
        return Promise.reject(new Error('transient'));
      }
      return new Promise((resolve) => {
        resolveImport = resolve;
      });
    },
  });

  // Wait for initial rejected attempt so activeMount clears cleanly via finally().
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(importCalls, 1);

  const hit = { closest: () => ({}) };
  env.listeners.get('pointerdown')({ target: hit });
  env.listeners.get('focusin')({ target: hit });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(importCalls, 2);

  resolveImport({
    mountBklitCharts() {
      mountCalls += 1;
      return { mounted: 1 };
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mountCalls, 1);
  assert.equal(env.listeners.size, 0);
  stop();
});

test('initBklitLoader stops listening for hovers after a failed import, but a deliberate gesture still retries', async () => {
  const env = createFakeEnv({ withObserver: false, withIdle: false, withTimer: false });
  const status = {};
  env.doc.setTargets([{ querySelector: () => status }]);
  let importCalls = 0;
  const stop = initBklitLoader({
    document: env.doc,
    window: env.win,
    importer: () => {
      importCalls += 1;
      return Promise.reject(new Error('offline'));
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(importCalls, 1);
  assert.match(status.textContent, /chart could not load/);
  assert.equal(env.listeners.has('pointerover'), false, 'a hover must not retry the import');
  env.listeners.get('submit')({ target: { closest: () => ({}) } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(importCalls, 2);
  stop();
});

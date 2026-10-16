/* Shared settings migration and monotonic pacing. */
(function () {
  const ns = globalThis.__PURE = globalThis.__PURE || {};
  const defaults = {
    intervalMs: 1000, scrollIntervalMs: 600, pacingSchemaVersion: 4,
    distance: 'keep', customCity: '', autoFilters: true, dryRun: false,
    dailyCap: 0
  };
  function milliseconds(value, fallback) {
    const number = Number(value);
    return value !== '' && value != null && Number.isFinite(number) && number >= 0
      ? Math.min(2147483647, Math.round(number)) : fallback;
  }
  function midpoint(min, max, fallback) {
    const low = milliseconds(min, fallback);
    return Math.round((low + Math.max(low, milliseconds(max, low))) / 2);
  }
  ns.normalizeConfig = function (saved = {}) {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = {};
    const migrated = saved.pacingSchemaVersion !== 4;
    return {
      intervalMs: migrated && Object.keys(saved).length
        ? saved.instant !== false ? 0 : midpoint(saved.minDelay, saved.maxDelay, defaults.intervalMs)
        : milliseconds(saved.intervalMs, defaults.intervalMs),
      scrollIntervalMs: migrated && Object.keys(saved).length
        ? midpoint(saved.scrollPauseMin, saved.scrollPauseMax, defaults.scrollIntervalMs)
        : milliseconds(saved.scrollIntervalMs, defaults.scrollIntervalMs),
      pacingSchemaVersion: 4,
      distance: typeof saved.distance === 'string' ? saved.distance : defaults.distance,
      customCity: typeof saved.customCity === 'string' ? saved.customCity.trim() : '',
      autoFilters: saved.autoFilters !== false,
      dryRun: saved.dryRun === true,
      dailyCap: milliseconds(saved.dailyCap, 0)
    };
  };
  ns.cleanLikedCache = function (saved, now = Date.now()) {
    return Object.fromEntries(Object.entries(saved && typeof saved === 'object' ? saved : {})
      .map(([id, entry]) => [id, typeof entry === 'number' ? { ts: entry, outcome: 'confirmed' } : entry])
      .filter(([id, entry]) => id && entry && Number.isFinite(entry.ts) && entry.ts <= now && now - entry.ts < 86400000 && ['confirmed', 'already'].includes(entry.outcome))
      .sort((a, b) => b[1].ts - a[1].ts).slice(0, 5000));
  };
  ns.defaults = defaults;
  ns.paceRemaining = (lastStart, interval, now) => lastStart == null ? 0 : Math.max(0, lastStart + interval - now);
})();

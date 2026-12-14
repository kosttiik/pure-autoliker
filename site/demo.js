// Browser-only adapter: the actual popup runs unchanged against sample data.
(() => {
  const params = new URLSearchParams(location.search);
  const lang = params.get('lang') === 'en' ? 'en' : 'ru';
  window.__PURE_DEMO_LANG__ = lang;
  const saved = { popupCompact: params.get('compact') === '1', cfg: { pacingSchemaVersion: 4, intervalMs: 1000, scrollIntervalMs: 600 } };
  let animateSize = false;
  const reportSize = () => {
    parent.postMessage({ type: 'pure-demo-size', width: saved.popupCompact ? 380 : 800, height: saved.popupCompact && !document.documentElement.classList.contains('clear-view') ? 504 : 600, animate: animateSize }, location.origin === 'null' ? '*' : location.origin);
    animateSize = false;
  };
  window.__PURE_DEMO_SIZE__ = reportSize;
  window.__PURE_DEMO_TRANSITION__ = (commit, event) => {
    animateSize = event.detail !== 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    commit();
  };
  const listeners = new Set();
  const state = { ok: true, onFeed: true, running: false, paused: false, phase: 'stopped', session: 0, today: 0, total: 0, queue: [], seq: 0 };
  const descriptions = lang === 'en'
    ? ['🍭 Coffee and a walk around the city', '🫶 Looking for someone close', '🥨 Say hello and we’ll see']
    : ['🍭 Кофе и прогулка по городу', '🫶 Хочется найти близкого человека', '🥨 Напиши, а там посмотрим'];
  let timer, serial = 0;
  const publish = () => { state.seq++; listeners.forEach(listener => listener({ snapshot: { ...state } })); };
  function step() {
    if (!state.running) return;
    state.queue = state.queue.slice(-12);
    const id = 'demo-' + serial++;
    const entry = { id, label: descriptions[serial % descriptions.length], phase: 'pending', terminal: false };
    state.queue.push(entry); publish();
    timer = setTimeout(() => {
      if (!state.running) return;
      entry.phase = 'confirmed'; entry.terminal = true;
      state.session++; state.today++; state.total++; publish();
      setTimeout(() => {
        if (!state.queue.includes(entry)) return;
        state.queue = state.queue.filter(item => item !== entry);
        publish();
      }, 5000);
      timer = setTimeout(step, Math.max(100, saved.cfg.intervalMs || 0));
    }, 400);
  }
  function clearStep() {
    if (!state.running) return;
    state.clearQueue = [{ id: 'clear-' + serial++, label: descriptions[serial % descriptions.length], phase: 'pending', terminal: false }]; publish();
    timer = setTimeout(() => {
      if (!state.running) return;
      state.clearQueue[0].phase = 'confirmed'; state.clearQueue[0].terminal = true;
      state.clearCount++; state.statusText = lang === 'ru' ? 'Очищаю блоклист…' : 'Clearing blocklist…'; publish();
      if (state.clearCount < 3) clearStep();
      else { state.running = false; state.phase = 'stopped'; state.statusText = lang === 'ru' ? 'Подходящих анкет больше не найдено.' : 'No more matching profiles found.'; publish(); }
    }, 600);
  }
  window.__PURE_DEMO_API__ = {
    storage: { local: {
      get: (keys, callback) => queueMicrotask(() => { callback(saved); if (keys.includes('popupCompact')) reportSize(); }),
      set: (data, callback) => { Object.assign(saved, data); callback?.(); if ('popupCompact' in data) reportSize(); }
    } },
    tabs: { query: (_, callback) => callback([{ id: 1 }]) },
    runtime: {
      lastError: null,
      connect: () => ({ onMessage: { addListener: listener => listeners.add(listener) }, onDisconnect: { addListener() {} }, postMessage() {} }),
      sendMessage: (message, callback) => queueMicrotask(() => {
        if (message.cmd === 'config.save') { saved.cfg = message.cfg; callback?.({ ok: true }); return; }
        if (message.cmd === 'clear.start') {
          clearTimeout(timer); state.runMode = 'clear'; state.clearQueue = []; state.clearCount = 0; state.running = true; state.phase = 'running'; state.startedAt = Date.now();
          state.statusText = lang === 'ru' ? 'Очищаю блоклист…' : 'Clearing blocklist…'; publish(); clearStep();
        }
        if (message.cmd === 'run.start' || message.cmd === 'run.resume') {
          state.runMode = 'likes';
          clearTimeout(timer); state.running = true; state.phase = 'running'; state.startedAt = Date.now();
          state.queue = []; saved.cfg = message.cfg || saved.cfg; step();
        }
        if (message.cmd === 'run.stop') {
          clearTimeout(timer); state.running = false; state.phase = 'stopped';
          [...(state.queue || []), ...(state.clearQueue || [])].forEach(item => { if (!item.terminal) { item.phase = 'cancelled'; item.terminal = true; } }); publish();
        }
        callback?.({ ...state });
      })
    }
  };
})();

// Browser-only adapter: the actual popup runs unchanged against sample data.
(() => {
  const params = new URLSearchParams(location.search);
  const lang = params.get('lang') === 'en' ? 'en' : 'ru';
  window.__PURE_DEMO_LANG__ = lang;
  const saved = { popupCompact: params.get('compact') === '1', cfg: { pacingSchemaVersion: 4, intervalMs: 1000, scrollIntervalMs: 600 } };
  const reportSize = () => parent.postMessage({ type: 'pure-demo-size', width: saved.popupCompact ? 380 : 800 }, location.origin);
  const listeners = new Set();
  const state = { ok: true, onFeed: true, running: false, paused: false, phase: 'stopped', session: 0, today: 0, total: 0, queue: [], seq: 0 };
  const descriptions = lang === 'en'
    ? ['🍭 Coffee and a walk around the city', '🫶 Looking for someone close', '🥨 Say hello and we’ll see']
    : ['🍭 Кофе и прогулка по городу', '🫶 Хочется найти близкого человека', '🥨 Напиши, а там посмотрим'];
  let timer, serial = 0;
  const publish = () => { state.seq++; listeners.forEach(listener => listener({ snapshot: { ...state } })); };
  function step() {
    if (!state.running) return;
    state.queue = state.queue.filter(item => !item.terminal);
    const id = 'demo-' + serial++;
    const entry = { id, label: descriptions[serial % descriptions.length], phase: 'pending', terminal: false };
    state.queue.push(entry); publish();
    timer = setTimeout(() => {
      if (!state.running) return;
      entry.phase = 'confirmed'; entry.terminal = true;
      state.session++; state.today++; state.total++; publish();
      timer = setTimeout(step, Math.max(100, saved.cfg.intervalMs || 0));
    }, 400);
  }
  window.chrome = {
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
        if (message.cmd === 'run.start' || message.cmd === 'run.resume') {
          clearTimeout(timer); state.running = true; state.phase = 'running'; state.startedAt = Date.now();
          state.queue = []; saved.cfg = message.cfg || saved.cfg; step();
        }
        if (message.cmd === 'run.stop') {
          clearTimeout(timer); state.running = false; state.phase = 'stopped';
          state.queue.forEach(item => { if (!item.terminal) { item.phase = 'cancelled'; item.terminal = true; } }); publish();
        }
        callback?.({ ...state });
      })
    }
  };
})();

/* Pure Auto-Liker — popup: settings, speed presets, start/stop, status polling. */
(function () {
  const I = window.__PURE_I18N;

  // English is the default markup language; translations are applied only from
  // the dictionary, so unknown keys keep the markup text.
  function applyI18n() {
    document.documentElement.lang = I.lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = I.t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = I.t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = I.t(el.dataset.i18nPh); });
    document.querySelectorAll('[data-i18n-label]').forEach((el) => { el.label = I.t(el.dataset.i18nLabel); });
    // City options display the same label the site uses.
    document.querySelectorAll('[data-i18n-loc]').forEach((el) => { el.textContent = I.locationLabel(el.dataset.i18nLoc); });
  }
  applyI18n();

  // cfg.distance from v2.0 stored raw Russian site labels — map them to the
  // neutral keys introduced with i18n.
  const LEGACY_DISTANCE = {
    'Рядом': 'dist_near', 'Соседи': 'dist_neighbors', 'Неподалёку': 'dist_notfar',
    'На горизонте': 'dist_horizon', 'Далеко, но близко': 'dist_far', 'Вся вселенная': 'dist_universe',
    'Москва': 'city_moscow', 'Санкт-Петербург': 'city_spb', 'Лондон': 'city_london',
    'Нью-Йорк': 'city_ny', 'Париж': 'city_paris', 'Лос-Анджелес': 'city_la',
    'Берлин': 'city_berlin', 'Дубай': 'city_dubai', 'Стамбул': 'city_istanbul', 'Сингапур': 'city_singapore'
  };

  const DEFAULTS = {
    minDelay: 800, maxDelay: 1200, longPauseEvery: 40,
    distance: 'keep', customCity: '', autoFilters: true, dryRun: false, dailyCap: 0,
    scrollPauseMin: 600, scrollPauseMax: 1400, instant: true, pacingSchemaVersion: 3, scrollPacingConfigured: true
  };

  // A preset is highlighted only when ALL of its values match the form.
  const PRESETS = {
    calm:   { minDelay: 1500, maxDelay: 3000, longPauseEvery: 25, scrollPauseMin: 900, scrollPauseMax: 2000 },
    normal: { minDelay: 800,  maxDelay: 1200, longPauseEvery: 40, scrollPauseMin: 600, scrollPauseMax: 1400 },
    turbo:  { minDelay: 350,  maxDelay: 700, longPauseEvery: 60, scrollPauseMin: 300, scrollPauseMax: 800 }
  };

  const $ = (id) => document.getElementById(id);
  const numFields = ['minDelay', 'maxDelay', 'longPauseEvery', 'dailyCap', 'scrollPauseMin', 'scrollPauseMax'];

  function readForm() {
    const number = (id, fallback) => {
      const raw = $(id).value.trim();
      return raw === '' || !Number.isFinite(Number(raw)) ? fallback : Number(raw);
    };
    return {
      minDelay: Math.max(0, number('minDelay', DEFAULTS.minDelay)),
      maxDelay: Math.max(0, number('maxDelay', DEFAULTS.maxDelay)),
      longPauseEvery: Math.max(0, number('longPauseEvery', DEFAULTS.longPauseEvery)),
      dailyCap: Math.max(0, number('dailyCap', DEFAULTS.dailyCap)),
      distance: $('distance').value,
      customCity: $('customCity').value.trim(),
      autoFilters: $('autoFilters').checked,
      dryRun: $('dryRun').checked,
      scrollPauseMin: Math.max(0, number('scrollPauseMin', DEFAULTS.scrollPauseMin)),
      scrollPauseMax: Math.max(0, number('scrollPauseMax', DEFAULTS.scrollPauseMax)),
      instant: $('instantPace').checked,
      pacingSchemaVersion: 3,
      scrollPacingConfigured: true
    };
  }

  function fillForm(cfg) {
    $('minDelay').value = cfg.minDelay;
    $('maxDelay').value = cfg.maxDelay;
    $('longPauseEvery').value = cfg.longPauseEvery;
    $('dailyCap').value = cfg.dailyCap;
    $('distance').value = cfg.distance;
    if (!$('distance').value) $('distance').value = LEGACY_DISTANCE[cfg.distance] || 'keep';
    $('customCity').value = cfg.customCity || '';
    $('autoFilters').checked = !!cfg.autoFilters;
    $('dryRun').checked = !!cfg.dryRun;
    $('scrollPauseMin').value = cfg.scrollPauseMin;
    $('scrollPauseMax').value = cfg.scrollPauseMax;
    $('instantPace').checked = cfg.instant !== false;
    syncCustomCityRow();
    syncPresetHighlight();
  }

  function syncCustomCityRow() {
    $('customCityRow').hidden = $('distance').value !== 'custom';
  }

  function syncPresetHighlight() {
    const cfg = readForm();
    let active = null;
    if (!cfg.instant) {
      for (const name in PRESETS) {
        const p = PRESETS[name];
        if (Object.keys(p).every((k) => +cfg[k] === p[k])) { active = name; break; }
      }
    }
    document.querySelectorAll('.preset').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === active);
    });
  }

  let toastTimer = null;
  function showToast() {
    const t = $('toast');
    t.textContent = I.t('toast_saved');
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 1400);
  }

  function showToastText(text) {
    const t = $('toast');
    if (text) t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 1400);
  }

  function saveCfg() {
    const cfg = readForm();
    chrome.storage.local.set({ cfg });
    sendToTab({ cmd: 'saveCfg', cfg });
    syncPresetHighlight();
    showToast();
  }

  function getActiveTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs && tabs[0]));
    });
  }

  async function sendToTab(msg) {
    const tab = await getActiveTab();
    let payload = msg;
    if (msg.cmd === 'start') payload = { cmd: 'run.start', cfg: msg.cfg, preferredTabId: tab && tab.id };
    else if (msg.cmd === 'stop') payload = { cmd: 'run.stop' };
    else if (msg.cmd === 'resume') payload = { cmd: 'run.resume' };
    else if (msg.cmd === 'getStatus') payload = { cmd: 'run.status' };
    else if (msg.cmd === 'saveCfg') payload = { cmd: 'config.save', cfg: msg.cfg };
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (resp) => {
        if (chrome.runtime.lastError) { renderNoTab(); resolve(null); return; }
        resolve(resp || null);
      });
    });
  }

  function renderNoTab() {
    $('dot').className = 'dot';
    $('statusText').textContent = I.t('open_feed');
  }

  function setNum(id, val) {
    const el = $(id);
    const next = String(val);
    if (el.textContent === next) return;
    el.textContent = next;
    el.classList.remove('bump');
    void el.offsetWidth; // restart the animation
    el.classList.add('bump');
  }

  function render(st) {
    if (!st) return;
    const dot = $('dot');
    dot.className = 'dot' + (st.paused ? ' pause' : st.running ? ' run' : st.lastError ? ' err' : '');
    $('statusText').textContent = st.statusText || I.t(st.running ? 'status_running' : 'status_stopped');
    const event = $('lastEvent');
    if (event) {
      const nextEvent = st.lastEvent || '';
      if (event.textContent !== nextEvent && nextEvent) {
        event.classList.remove('event-in');
        void event.offsetWidth;
        event.classList.add('event-in');
      }
      event.hidden = !nextEvent;
      event.textContent = nextEvent;
    }
    setNum('cSession', st.session || 0);
    setNum('cToday', st.today || 0);
    setNum('cTotal', st.total || 0);

    const modeChip = $('modeChip');
    if (st.running && st.currentMode) { modeChip.hidden = false; $('cMode').textContent = st.currentMode; }
    else modeChip.hidden = true;

    const rateChip = $('rateChip');
    const elapsed = st.startedAt ? Date.now() - st.startedAt : 0;
    if (st.running && st.session >= 3 && elapsed > 60000) {
      rateChip.hidden = false;
      $('cRate').textContent = Math.round(st.session * 3600000 / elapsed);
    } else rateChip.hidden = true;

    document.body.classList.toggle('is-running', !!st.running && !st.paused);
    document.body.classList.toggle('is-paused', !!st.paused);
    document.body.dataset.phase = st.phase || (st.paused ? 'paused' : st.running ? 'running' : 'stopped');

    const err = $('err');
    if (st.lastError) { err.hidden = false; err.textContent = st.lastError; }
    else err.hidden = true;

    const note = $('filterNote');
    if (st.filterNote && st.filterNote.text) {
      note.hidden = false;
      note.textContent = st.filterNote.text;
      note.classList.toggle('warn', !st.filterNote.ok);
    } else note.hidden = true;
    const resume = $('resumeBtn');
    if (resume) resume.hidden = !st.paused;
    const start = $('startBtn');
    if (start) start.disabled = !!st.running;
    const stop = $('stopBtn');
    if (stop) stop.disabled = !st.running && !st.paused;
  }

  $('startBtn').addEventListener('click', async () => {
    const cfg = readForm();
    chrome.storage.local.set({ cfg });
    const st = await sendToTab({ cmd: 'start', cfg });
    render(st);
  });
  $('stopBtn').addEventListener('click', async () => {
    const st = await sendToTab({ cmd: 'stop' });
    render(st);
  });
  const resumeBtn = $('resumeBtn');
  if (resumeBtn) resumeBtn.addEventListener('click', async () => render(await sendToTab({ cmd: 'resume' })));
  const diagBtn = $('diagBtn');
  if (diagBtn) diagBtn.addEventListener('click', async () => {
    const st = await sendToTab({ cmd: 'getStatus' }) || {};
    const text = ['Pure Auto-Liker 3.0.0', 'phase=' + (st.phase || '?'), 'feed=' + (st.onFeed ? 'yes' : 'no'), 'session=' + (st.session || 0), 'today=' + (st.today || 0), 'total=' + (st.total || 0), 'http=' + (st.lastHttpStatus || 0), 'last=' + (st.lastEvent || '-'), 'error=' + (st.lastError || '-')].join('\n');
    try { await navigator.clipboard.writeText(text); showToastText(I.t('toast_diag')); }
    catch (e) { showToastText(I.t('toast_copy_failed')); }
  });

  document.querySelectorAll('.preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = PRESETS[btn.dataset.preset];
      for (const k in p) $(k).value = p[k];
      $('instantPace').checked = false;
      saveCfg();
    });
  });

  numFields.forEach((id) => $(id).addEventListener('change', saveCfg));
  $('autoFilters').addEventListener('change', saveCfg);
  $('dryRun').addEventListener('change', saveCfg);
  $('instantPace').addEventListener('change', saveCfg);
  $('distance').addEventListener('change', () => { syncCustomCityRow(); saveCfg(); });

  // Typed by hand — debounce so the toast doesn't fire on every keystroke.
  let cityTimer = null;
  $('customCity').addEventListener('input', () => {
    clearTimeout(cityTimer);
    cityTimer = setTimeout(saveCfg, 600);
  });

  chrome.storage.local.get(['cfg'], (data) => {
    const cfg = Object.assign({}, DEFAULTS, data.cfg || {});
    if (data.cfg && (data.cfg.pacingSchemaVersion !== 3 || !data.cfg.scrollPacingConfigured)) {
      // Keep old saved speed values; the new switch controls instant mode.
      cfg.instant = data.cfg.instant !== false;
      if (!data.cfg.scrollPacingConfigured && Number(data.cfg.scrollPauseMin) === 0 && Number(data.cfg.scrollPauseMax) === 0) {
        cfg.scrollPauseMin = DEFAULTS.scrollPauseMin;
        cfg.scrollPauseMax = DEFAULTS.scrollPauseMax;
      }
      cfg.pacingSchemaVersion = 3;
      cfg.scrollPacingConfigured = true;
      chrome.storage.local.set({ cfg });
    }
    fillForm(cfg);
  });
  async function poll() { render(await sendToTab({ cmd: 'getStatus' })); }
  poll();
  setInterval(poll, 1000);
})();

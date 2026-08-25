/* Pure Auto-Liker — live session cockpit, settings and status stream. */
(function () {
  const I = window.__PURE_I18N;

  function applyI18n() {
    document.documentElement.lang = I.lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = I.t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = I.t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = I.t(el.dataset.i18nPh); });
    document.querySelectorAll('[data-i18n-label]').forEach((el) => { el.label = I.t(el.dataset.i18nLabel); });
    document.querySelectorAll('[data-i18n-loc]').forEach((el) => { el.textContent = I.locationLabel(el.dataset.i18nLoc); });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', I.t(el.dataset.i18nAria)); });
  }
  applyI18n();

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
  const PRESETS = {
    calm: { minDelay: 1500, maxDelay: 3000, longPauseEvery: 25, scrollPauseMin: 900, scrollPauseMax: 2000 },
    normal: { minDelay: 800, maxDelay: 1200, longPauseEvery: 40, scrollPauseMin: 600, scrollPauseMax: 1400 },
    turbo: { minDelay: 350, maxDelay: 700, longPauseEvery: 60, scrollPauseMin: 300, scrollPauseMax: 800 }
  };
  const $ = (id) => document.getElementById(id);
  const numFields = ['minDelay', 'maxDelay', 'longPauseEvery', 'dailyCap', 'scrollPauseMin', 'scrollPauseMax'];
  const PHASES = new Set([
    'stopped', 'starting', 'setting_location', 'searching', 'scrolling', 'waiting_pace',
    'waiting_long', 'waiting_overlay', 'clicking', 'request_pending', 'confirmed',
    'already', 'retry_wait', 'dry_run', 'cap_reached', 'paused', 'no_feed'
  ]);
  const PHASE_STATUS_KEYS = {
    stopped: 'status_stopped', starting: 'status_starting', setting_location: 'status_set_location',
    searching: 'status_search', scrolling: 'status_scroll', waiting_pace: 'status_waiting',
    waiting_long: 'status_longpause', waiting_overlay: 'status_overlay', clicking: 'status_like',
    request_pending: 'status_confirming', confirmed: 'status_confirmed', already: 'status_already',
    retry_wait: 'status_retrying', dry_run: 'status_dryrun', cap_reached: 'status_cap',
    paused: 'status_paused', no_feed: 'open_feed'
  };
  const RAW_STATUS_KEYS = {
    stopped: 'status_stopped', running: 'status_running',
    'starting…': 'status_starting', 'starting...': 'status_starting',
    paused: 'status_paused', open_feed: 'open_feed',
    'content unavailable': 'status_unavailable', 'tab closed': 'status_tab_closed'
  };
  const TIMEOUT_REVEAL_MS = 2400;
  let lastSnapshot = null;
  let statusPort = null;
  let reconnectTimer = null;
  let toastTimer = null;
  let stableStatusKey = '';
  let stableStatusSince = 0;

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

  function syncCustomCityRow() { $('customCityRow').hidden = $('distance').value !== 'custom'; }

  function syncPresetHighlight() {
    const cfg = readForm();
    let active = null;
    if (!cfg.instant) {
      for (const name in PRESETS) {
        const preset = PRESETS[name];
        if (Object.keys(preset).every((key) => +cfg[key] === preset[key])) { active = name; break; }
      }
    }
    document.querySelectorAll('.preset').forEach((button) => button.classList.toggle('active', button.dataset.preset === active));
  }

  function showToast(text) {
    const toast = $('toast');
    toast.textContent = text || I.t('toast_saved');
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 1400);
  }

  function getActiveTab() {
    return new Promise((resolve) => chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs && tabs[0])));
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
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) { if (msg.cmd === 'getStatus') renderNoFeed(); resolve(null); return; }
        resolve(response || null);
      });
    });
  }

  function saveCfg() {
    const cfg = readForm();
    chrome.storage.local.set({ cfg });
    sendToTab({ cmd: 'saveCfg', cfg });
    syncPresetHighlight();
    showToast();
  }

  function setNum(id, value) {
    const element = $(id);
    const next = String(value);
    if (element.textContent === next) return;
    element.textContent = next;
    element.classList.remove('bump');
    void element.offsetWidth;
    element.classList.add('bump');
  }

  function text(id, value) {
    const element = $(id);
    if (element && element.textContent !== String(value)) element.textContent = value;
  }

  function routeForPhase(phase) {
    if (['searching', 'setting_location', 'starting'].includes(phase)) return 'search';
    if (phase === 'scrolling') return 'scroll';
    if (['clicking', 'waiting_overlay', 'retry_wait', 'dry_run'].includes(phase)) return 'like';
    if (['request_pending', 'confirmed', 'already'].includes(phase)) return 'confirm';
    if (['waiting_pace', 'waiting_long'].includes(phase)) return 'confirm';
    return null;
  }

  function normalizePhase(phase, fallback) {
    return PHASES.has(phase) ? phase : (fallback || 'stopped');
  }

  function formatDuration(ms) {
    const seconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function formatWait(ms) {
    const seconds = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const second = I.t('time_second_short');
    const minute = I.t('time_minute_short');
    const hour = I.t('time_hour_short');
    if (seconds >= 3600) {
      const h = Math.floor(seconds / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      const s = seconds % 60;
      return h + hour + ' ' + String(m).padStart(2, '0') + minute + ' ' + String(s).padStart(2, '0') + second;
    }
    if (seconds >= 60) {
      return Math.floor(seconds / 60) + minute + ' ' + String(seconds % 60).padStart(2, '0') + second;
    }
    return seconds + second;
  }

  function renderRoute(phase) {
    const active = routeForPhase(phase);
    const order = ['search', 'scroll', 'like', 'confirm'];
    const activeIndex = active ? order.indexOf(active) : -1;
    document.querySelectorAll('.route-step').forEach((step) => {
      const index = order.indexOf(step.dataset.step);
      step.classList.toggle('active', index === activeIndex);
      step.classList.toggle('done', activeIndex >= 0 && index < activeIndex);
    });
  }

  function renderProgress(st, now) {
    const start = Number(st.phaseStartedAt) || 0;
    const end = Number(st.nextActionAt) || 0;
    const waiting = end > now && (start > 0 || Number(st.updatedAt) > 0);
    const activityWait = st.waitKind === 'search' || st.waitKind === 'scroll' || st.phase === 'scrolling';
    $('progressRow').classList.toggle('is-activity', activityWait);
    const stableSince = stableStatusSince || start || Number(st.updatedAt) || now;
    $('progressBar').parentElement.classList.toggle('is-visible', waiting && !activityWait && now - stableSince >= TIMEOUT_REVEAL_MS);
    let progress = 0;
    if (waiting && !activityWait) {
      const total = Math.max(1, end - start);
      progress = Math.min(1, Math.max(0, (now - start) / total));
      text('progressText', formatWait(end - now));
    } else if (activityWait) {
      text('progressText', '');
    } else if (st.running && !st.paused) {
      progress = .25;
      text('progressText', I.t('progress_active'));
    } else {
      progress = st.phase === 'confirmed' || st.phase === 'already' ? 1 : 0;
      text('progressText', st.paused ? I.t('progress_paused') : I.t('progress_idle'));
    }
    $('progressBar').style.setProperty('--progress', progress.toFixed(3));
  }

  function renderLiveClock(now) {
    if (!lastSnapshot) return;
    const st = lastSnapshot;
    if (st.nextActionAt && st.nextActionAt > now) text('statusClock', formatWait(st.nextActionAt - now));
    else if (st.startedAt && (st.running || st.paused)) text('statusClock', formatDuration(now - st.startedAt));
    else text('statusClock', '—');
    renderProgress(st, now);
  }

  function phaseDetail(st) {
    if (st.lastError) return I.t('status_detail_error');
    if (st.filterNote && st.filterNote.text && (!st.lastEvent || ['setting_location', 'starting'].includes(st.phase))) return st.filterNote.text;
    if (st.pending) return I.t('status_detail_pending', { count: st.pending });
    if (st.paused) return I.t('status_detail_paused');
    if (!st.running && st.phase === 'cap_reached') return I.t('status_detail_cap');
    if (!st.running && st.phase === 'stopped') return I.t('status_detail_idle');
    return st.currentMode ? I.t('status_detail_mode', { mode: st.currentMode }) : I.t('status_detail_active');
  }

  function localizedStatus(st, phase, noFeed) {
    if (noFeed) return I.t('open_feed');
    const raw = String(st.statusText || '').trim();
    const rawKey = RAW_STATUS_KEYS[raw.toLowerCase()];
    if (rawKey) {
      if (rawKey === 'status_set_location') return I.t(rawKey, { label: st.currentMode || I.t('mode_current') });
      return I.t(rawKey);
    }
    if (raw) return raw;
    if (phase === 'setting_location') return I.t('status_set_location', { label: st.currentMode || I.t('mode_current') });
    return I.t(PHASE_STATUS_KEYS[phase] || (st.running ? 'status_running' : 'status_stopped'));
  }

  function rememberStatusStability(st, phase, status) {
    const key = [phase, status, Number(st.phaseStartedAt) || 0].join('|');
    if (key !== stableStatusKey) {
      stableStatusKey = key;
      stableStatusSince = Date.now();
    }
  }

  function renderNoFeed() {
    if (lastSnapshot && (lastSnapshot.running || lastSnapshot.paused)) return;
    render({ running: false, paused: false, phase: 'no_feed', statusText: I.t('open_feed'), statusDetail: I.t('status_detail_no_feed'), session: 0, today: 0, total: 0, seq: 0 });
  }

  function render(st) {
    if (!st) return;
    const sameRun = !st.runId || !lastSnapshot || !lastSnapshot.runId || Number(st.runId) === Number(lastSnapshot.runId);
    if (sameRun && lastSnapshot && Number(st.seq) && Number(lastSnapshot.seq) > Number(st.seq)) return;
    lastSnapshot = Object.assign({}, lastSnapshot || {}, st);
    const snapshot = lastSnapshot;
    const noFeed = snapshot.error === 'open_feed' || (snapshot.onFeed === false && !snapshot.running && !snapshot.paused && !snapshot.lastError && (snapshot.phase === 'stopped' || snapshot.phase === 'no_feed'));
    const phase = noFeed ? 'no_feed' : normalizePhase(snapshot.phase, snapshot.paused ? 'paused' : snapshot.running ? 'searching' : 'stopped');
    const status = localizedStatus(snapshot, phase, noFeed);
    rememberStatusStability(snapshot, phase, status);
    const statusText = $('statusText');
    if (statusText.textContent !== status) {
      $('statusText').textContent = status;
      $('statusText').parentElement.classList.remove('status-in');
      void statusText.offsetWidth;
      statusText.parentElement.classList.add('status-in');
    }
    text('statusDetail', noFeed ? I.t('status_detail_no_feed') : snapshot.statusDetail || phaseDetail(snapshot));
    text('lastEvent', snapshot.lastEvent || '—');
    text('cMode', snapshot.currentMode || I.t('mode_current'));
    setNum('cSession', snapshot.session || 0);
    setNum('cToday', snapshot.today || 0);
    setNum('cTotal', snapshot.total || 0);

    const dot = $('dot');
    dot.className = 'connection-dot' + (snapshot.paused ? ' pause' : snapshot.running ? ' run' : snapshot.lastError || phase === 'no_feed' ? ' err' : '');
    text('connectionText', snapshot.running ? I.t('connection_running') : snapshot.paused ? I.t('connection_paused') : snapshot.lastError || phase === 'no_feed' ? I.t('connection_attention') : I.t('connection_idle'));
    document.body.dataset.phase = phase;
    document.body.classList.toggle('is-running', !!snapshot.running && !snapshot.paused);
    renderRoute(phase);
    renderLiveClock(Date.now());

    const primary = $('startBtn');
    const paused = !!snapshot.paused;
    text('startLabel', paused ? I.t('btn_resume') : I.t('btn_start'));
    text('startIcon', paused ? '↻' : '▶');
    primary.disabled = !!snapshot.running && !paused;
    $('stopBtn').disabled = !snapshot.running && !snapshot.paused;
  }

  function connectStatusStream() {
    if (statusPort) return;
    try {
      statusPort = chrome.runtime.connect({ name: 'pure-status' });
      statusPort.onMessage.addListener((message) => {
        if (message && message.snapshot) render(message.snapshot);
      });
      statusPort.onDisconnect.addListener(() => {
        statusPort = null;
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectStatusStream, 260);
      });
    } catch (e) { statusPort = null; }
  }

  $('startBtn').addEventListener('click', async () => {
    if (lastSnapshot && lastSnapshot.paused) {
      const status = await sendToTab({ cmd: 'resume' });
      if (status) render(status); else renderNoFeed();
    }
    else {
      const cfg = readForm();
      chrome.storage.local.set({ cfg });
      const status = await sendToTab({ cmd: 'start', cfg });
      if (status) render(status); else renderNoFeed();
    }
  });
  $('stopBtn').addEventListener('click', async () => render(await sendToTab({ cmd: 'stop' })));
  $('diagBtn').addEventListener('click', async () => {
    const st = await sendToTab({ cmd: 'getStatus' }) || lastSnapshot || {};
    const lines = [
      'Pure Auto-Liker 3.0.1', 'phase=' + (st.phase || '?'), 'seq=' + (st.seq || 0),
      'feed=' + (st.onFeed ? 'yes' : 'no'), 'session=' + (st.session || 0),
      'today=' + (st.today || 0), 'total=' + (st.total || 0), 'http=' + (st.lastHttpStatus || 0),
      'phaseStartedAt=' + (st.phaseStartedAt || '-'), 'nextActionAt=' + (st.nextActionAt || '-'),
      'last=' + (st.lastEvent || '-'), 'error=' + (st.lastError || '-')
    ];
    try { await navigator.clipboard.writeText(lines.join('\n')); showToast(I.t('toast_diag')); }
    catch (e) { showToast(I.t('toast_copy_failed')); }
  });
  document.querySelectorAll('.preset').forEach((button) => button.addEventListener('click', () => {
    const preset = PRESETS[button.dataset.preset];
    for (const key in preset) $(key).value = preset[key];
    $('instantPace').checked = false;
    saveCfg();
  }));
  numFields.forEach((id) => $(id).addEventListener('change', saveCfg));
  $('autoFilters').addEventListener('change', saveCfg);
  $('dryRun').addEventListener('change', saveCfg);
  $('instantPace').addEventListener('change', saveCfg);
  $('distance').addEventListener('change', () => { syncCustomCityRow(); saveCfg(); });
  let cityTimer = null;
  $('customCity').addEventListener('input', () => {
    clearTimeout(cityTimer);
    cityTimer = setTimeout(saveCfg, 600);
  });

  chrome.storage.local.get(['cfg'], (data) => {
    const cfg = Object.assign({}, DEFAULTS, data.cfg || {});
    if (data.cfg && (data.cfg.pacingSchemaVersion !== 3 || !data.cfg.scrollPacingConfigured)) {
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

  connectStatusStream();
  sendToTab({ cmd: 'getStatus' }).then((st) => { if (st) render(st); else renderNoFeed(); });
  setInterval(() => sendToTab({ cmd: 'getStatus' }).then((st) => st && render(st)), 10000);
  setInterval(() => renderLiveClock(Date.now()), 100);
})();

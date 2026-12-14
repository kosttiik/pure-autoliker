/* Pure Auto-Liker — live session cockpit, settings and status stream. */
(function () {
  const chrome = window.__PURE_DEMO_API__ || window.chrome;
  const I = window.__PURE_I18N;
  const iconMarkup = name => '<svg class="icon" viewBox="0 0 256 256" aria-hidden="true"><use href="#' + name + '"/></svg>';
  const sliders = { intervalMs: 'intervalRange', scrollIntervalMs: 'scrollRange' };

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
  const DEFAULTS = window.__PURE.defaults;
  const normalizeConfig = window.__PURE.normalizeConfig;
  const $ = (id) => document.getElementById(id);
  const numFields = ['intervalMs', 'scrollIntervalMs', 'dailyCap'];
  const PHASES = new Set([
    'stopped', 'starting', 'setting_location', 'searching', 'scrolling', 'waiting_pace',
    'recovering_chat', 'waiting_overlay', 'clicking', 'request_pending', 'confirmed',
    'already', 'retry_wait', 'dry_run', 'cap_reached', 'paused', 'no_feed'
  ]);
  const PHASE_STATUS_KEYS = {
    stopped: 'status_stopped', starting: 'status_starting', setting_location: 'status_set_location',
    searching: 'status_search', scrolling: 'status_scroll', waiting_pace: 'status_waiting',
    recovering_chat: 'status_return_feed', waiting_overlay: 'status_overlay', clicking: 'status_like',
    request_pending: 'status_confirming', confirmed: 'status_confirmed', already: 'status_already',
    retry_wait: 'status_retrying', dry_run: 'status_dryrun', cap_reached: 'status_cap',
    paused: 'status_paused', no_feed: 'open_feed'
  };
  const RAW_STATUS_KEYS = {
    stopped: 'status_stopped', running: 'status_running',
    connecting: 'status_connecting',
    'starting…': 'status_starting', 'starting...': 'status_starting',
    paused: 'status_paused', open_feed: 'open_feed',
    'content unavailable': 'status_unavailable', 'tab closed': 'status_tab_closed'
  };
  let lastSnapshot = null;
  let statusPort = null;
  let reconnectTimer = null;
  let toastTimer = null;

  function readForm() {
    const number = (id, fallback) => {
      const raw = $(id).value.trim();
      return raw === '' || !Number.isFinite(Number(raw)) ? fallback : Number(raw);
    };
    return normalizeConfig({
      intervalMs: number('intervalMs', DEFAULTS.intervalMs),
      scrollIntervalMs: number('scrollIntervalMs', DEFAULTS.scrollIntervalMs),
      dailyCap: number('dailyCap', 0),
      pacingSchemaVersion: 4,
      distance: $('distance').value,
      customCity: $('customCity').value.trim(),
      autoFilters: $('autoFilters').checked,
      dryRun: $('dryRun').checked
    });
  }

  function fillForm(cfg) {
    numFields.forEach(id => { $(id).value = cfg[id]; });
    $('distance').value = cfg.distance;
    if (!$('distance').value) $('distance').value = LEGACY_DISTANCE[cfg.distance] || 'keep';
    $('customCity').value = cfg.customCity || '';
    $('autoFilters').checked = cfg.autoFilters;
    $('dryRun').checked = cfg.dryRun;
    syncCustomCityRow();
    syncSliders();
  }

  function syncCustomCityRow() { $('customCityRow').hidden = $('distance').value !== 'custom'; }

  function showToast(message, type = 'success') {
    const toast = $('toast');
    $('toastText').textContent = message || I.t('toast_saved');
    $('toastIcon').innerHTML = iconMarkup(type === 'error' ? 'warning-circle' : type === 'loading' ? 'hourglass-medium' : 'check-circle');
    toast.dataset.type = type;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
    toast.inert = false;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    if (type !== 'loading') toastTimer = setTimeout(hideToast, type === 'error' ? 5000 : 2400);
  }
  function hideToast() { clearTimeout(toastTimer); $('toast').classList.remove('show'); $('toast').inert = true; }
  $('toastClose').addEventListener('click', hideToast);

  function getActiveTab() {
    return new Promise((resolve) => chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs && tabs[0])));
  }

  async function sendToTab(msg) {
    const tab = await getActiveTab();
    let payload = msg;
    if (msg.cmd === 'clear.start') payload = { cmd: 'clear.start', categories: msg.categories, cfg: readForm(), preferredTabId: tab && tab.id };
    else if (msg.cmd === 'start') payload = { cmd: 'run.start', cfg: msg.cfg, preferredTabId: tab && tab.id };
    else if (msg.cmd === 'stop') payload = { cmd: 'run.stop' };
    else if (msg.cmd === 'resume') payload = { cmd: 'run.resume', cfg: readForm() };
    else if (msg.cmd === 'getStatus') payload = { cmd: 'run.status' };
    else if (msg.cmd === 'saveCfg') payload = { cmd: 'config.save', cfg: msg.cfg };
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) { if (msg.cmd === 'getStatus') renderNoFeed(); resolve(null); return; }
        resolve(response || null);
      });
    });
  }

  async function saveCfg() {
    const invalid = numFields.find(id => !$(id).checkValidity());
    if (invalid) { $(invalid).reportValidity(); return; }
    const cfg = readForm();
    fillForm(cfg);
    showToast(I.t('toast_saving'), 'loading');
    const response = await sendToTab({ cmd: 'saveCfg', cfg });
    showToast(I.t(response?.ok ? 'toast_saved' : 'toast_save_failed'), response?.ok ? 'success' : 'error');
  }

  function setNum(id, value) {
    const element = $(id);
    if (!element) return;
    const safe = Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.floor(Number(value)) : 0;
    const next = new Intl.NumberFormat(I.lang).format(safe);
    element.title = next;
    element.style.fontSize = next.length > 7 ? Math.max(10, Math.floor(125 / next.length)) + 'px' : '';
    if (element.textContent === next) return;
    element.textContent = next;

  }

  function text(id, value) {
    const element = $(id);
    if (element && element.textContent !== String(value)) element.textContent = value;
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
    if (ms > 0 && ms < 1000) return Math.ceil(ms) + (I.lang === 'ru' ? ' мс' : ' ms');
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

  function renderLiveClock(now) {
    if (!lastSnapshot) return;
    const st = lastSnapshot;
    if (st.nextActionAt && st.nextActionAt > now) text('statusClock', formatWait(st.nextActionAt - now));
    else if (st.startedAt && (st.running || st.paused)) text('statusClock', formatDuration(now - st.startedAt));
    else text('statusClock', '—');

  }

  function phaseDetail(st) {
    if (st.diagnostics?.waitReason === 'connection') return I.t('status_reconnecting');
    if (st.lastError) return I.t(st.lastError) === st.lastError ? st.lastError : I.t(st.lastError);
    if (st.filterNote && st.filterNote.text && (!st.lastEvent || ['setting_location', 'starting'].includes(st.phase))) return st.filterNote.text;
    if (st.pending) return I.t('status_detail_pending', { count: st.pending });
    if (st.paused) return I.t('status_detail_paused');
    if (!st.running && st.phase === 'cap_reached') return I.t('status_detail_cap');
    if (!st.running && st.phase === 'stopped') return I.t('status_detail_idle');
    return st.currentMode ? I.t('status_detail_mode', { mode: st.currentMode }) : I.t('status_detail_active');
  }

  function localizedStatus(st, phase, noFeed) {
    if (st.diagnostics?.waitReason === 'connection') return I.t('status_reconnecting');
    if (noFeed) return I.t('open_feed');
    if (phase === 'paused') return I.t('status_paused');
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

  function renderNoFeed() {
    if (lastSnapshot && (lastSnapshot.running || lastSnapshot.paused)) return;
    render({ running: false, paused: false, phase: 'no_feed', statusText: I.t('open_feed'), statusDetail: I.t('status_detail_no_feed'), session: 0, today: 0, total: 0, seq: 0 });
  }

  function render(st) {
    if (!st) return;
    if (st.runId != null && st.runId < lastSnapshot?.runId) return;
    const sameRun = st.runId == null || st.runId === lastSnapshot?.runId;
    if (sameRun && lastSnapshot && Number(st.seq) && Number(lastSnapshot.seq) > Number(st.seq)) return;
    lastSnapshot = Object.assign({}, sameRun ? lastSnapshot : null, { error: null, statusDetail: null }, st);
    const snapshot = lastSnapshot;
    const noFeed = (!snapshot.running && snapshot.error === 'open_feed') || (snapshot.onFeed === false && !snapshot.running && !snapshot.paused && !snapshot.lastError && (snapshot.phase === 'stopped' || snapshot.phase === 'no_feed'));
    const phase = noFeed ? 'no_feed' : normalizePhase(snapshot.phase, snapshot.paused ? 'paused' : snapshot.running ? 'searching' : 'stopped');
    const status = localizedStatus(snapshot, phase, noFeed);
    const statusText = $('statusText');
    if (statusText.textContent !== status) {
      $('statusText').textContent = status;

    }
    const detail = noFeed ? I.t('status_detail_no_feed') : snapshot.statusDetail || phaseDetail(snapshot);
    text('statusDetail', detail); $('statusDetail').title = detail;
    text('lastEvent', snapshot.lastEvent || '—');
    text('cMode', snapshot.currentMode || I.t('mode_current'));
    setNum('cSession', snapshot.session || 0);
    setNum('cToday', snapshot.today || 0);
    setNum('cTotal', snapshot.total || 0);
    document.querySelector('.summary').classList.toggle('large-counts', ['cSession', 'cToday', 'cTotal'].some(id => $(id).textContent.length > 11));

    const dot = $('dot');
    dot.className = 'connection-dot' + (snapshot.paused ? ' pause' : snapshot.running ? ' run' : snapshot.lastError || phase === 'no_feed' ? ' err' : '');
    text('connectionText', snapshot.running ? I.t('connection_running') : snapshot.paused ? I.t('connection_paused') : snapshot.lastError || phase === 'no_feed' ? I.t('connection_attention') : I.t('connection_idle'));
    document.body.dataset.phase = phase;
    document.body.classList.toggle('is-running', !!snapshot.running && !snapshot.paused);
    renderQueue(snapshot.queue || []);
    renderQueue(snapshot.clearQueue || [], 'clear');
    renderLiveClock(Date.now());

    const primary = $('startBtn');
    const paused = !!snapshot.paused;
    text('startLabel', paused ? I.t('btn_resume') : I.t('btn_start'));
    $('startIcon').innerHTML = iconMarkup(paused ? 'arrow-right' : 'play');
    const clearing = snapshot.runMode === 'clear';
    primary.disabled = (!!snapshot.running && !paused) || clearing && paused;
    $('clearStart').disabled = !!snapshot.running || paused;
    $('clearStop').disabled = !clearing || (!snapshot.running && !paused);
    if (clearing) text('clearStatus', (snapshot.lastError || snapshot.statusText || I.t('clear_running')) + ' · ' + I.t('clear_count', { count: snapshot.clearCount || 0 }));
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

  function showClearPage(show) {
    $('clearPanel').hidden = !show;
    $('settings').classList.toggle('clear-active', show);
    document.documentElement.classList.toggle('clear-view', show);
    window.__PURE_DEMO_SIZE__?.();
    if (show) requestAnimationFrame(() => renderQueue(lastSnapshot?.clearQueue || [], 'clear'));
    (show ? $('clearBack') : $('clearOpen')).focus();
  }
  $('clearOpen').addEventListener('click', () => showClearPage(true));
  $('clearBack').addEventListener('click', () => showClearPage(false));
  $('clearStart').addEventListener('click', async () => {
    const categories = [...document.querySelectorAll('#clearPanel input:checked')].map(input => input.value);
    if (!categories.length) { text('clearStatus', I.t('clear_choose')); return; }
    if (!confirm(I.t('clear_confirm'))) return;
    $('clearStart').disabled = true;
    const result = await sendToTab({ cmd: 'clear.start', categories });
    if (result?.ok === false || !result) { text('clearStatus', I.t(result?.error || 'content_unavailable')); $('clearStart').disabled = false; return; }
    render(result);
  });
  $('clearStop').addEventListener('click', async () => render(await sendToTab({ cmd: 'stop' })));
  $('startBtn').addEventListener('click', async () => {
    $('startBtn').disabled = true;
    text('statusText', I.t('status_connecting'));
    if (lastSnapshot && lastSnapshot.paused) {
      const status = await sendToTab({ cmd: 'resume' });
      if (status) render(status); else renderNoFeed();
    }
    else {
      const cfg = readForm();
      const status = await sendToTab({ cmd: 'start', cfg });
      if (status) render(status); else renderNoFeed();
    }
  });
  $('stopBtn').addEventListener('click', async () => render(await sendToTab({ cmd: 'stop' })));
  $('diagBtn').addEventListener('click', async () => {
    const st = await sendToTab({ cmd: 'getStatus' }) || lastSnapshot || {};
    const lines = [
      'Pure Auto-Liker 4.2.0', 'phase=' + (st.phase || '?'), 'seq=' + (st.seq || 0),
      'feed=' + (st.onFeed ? 'yes' : 'no'), 'session=' + (st.session || 0),
      'today=' + (st.today || 0), 'total=' + (st.total || 0), 'http=' + (st.lastHttpStatus || 0),
      'phaseStartedAt=' + (st.phaseStartedAt || '-'), 'nextActionAt=' + (st.nextActionAt || '-'),
      'attachMs=' + (st.diagnostics?.attachMs ?? '-'), 'actualIntervalMs=' + (st.diagnostics?.actualIntervalMs ?? '-'),
      'configuredIntervalMs=' + readForm().intervalMs,
      'actualScrollIntervalMs=' + (st.diagnostics?.actualScrollIntervalMs ?? '-'), 'configuredScrollIntervalMs=' + readForm().scrollIntervalMs,
      'waitReason=' + (st.diagnostics?.waitReason || '-'),
      'last=' + (st.lastEvent || '-'), 'error=' + (st.lastError || '-')
    ];
    try { await navigator.clipboard.writeText(lines.join('\n')); showToast(I.t('toast_diag')); }
    catch (e) { showToast(I.t('toast_copy_failed'), 'error'); }
  });
  numFields.forEach((id) => $(id).addEventListener('change', saveCfg));
  $('autoFilters').addEventListener('change', saveCfg);
  $('dryRun').addEventListener('change', saveCfg);
  $('distance').addEventListener('change', () => { syncCustomCityRow(); saveCfg(); });
  let cityTimer = null;
  $('customCity').addEventListener('input', () => {
    clearTimeout(cityTimer);
    cityTimer = setTimeout(saveCfg, 600);
  });

  chrome.storage.local.get(['cfg'], (data) => {
    const cfg = normalizeConfig(data.cfg);
    if (data.cfg && data.cfg.pacingSchemaVersion !== 4) chrome.storage.local.set({ cfg });
    fillForm(cfg);
  });

  const queuePages = { like: 0, clear: 0 };
  function renderQueue(queue, kind = 'like') {
    const ids = kind === 'clear' ? { list: 'clearQueue', count: 'clearQueueCount', prev: 'clearQueuePrev', next: 'clearQueueNext', empty: 'clear_queue_empty' } : { list: 'likeQueue', count: 'queueCount', prev: 'queuePrev', next: 'queueNext', empty: 'queue_empty' };
    let queuePage = queuePages[kind];
    queue = Array.isArray(queue) ? queue.filter(item => item && typeof item.id === 'string') : [];
    const ordered = queue.filter(item => !item.terminal).concat(queue.filter(item => item.terminal).reverse());
    const pageSize = Math.max(1, Math.min(6, Math.floor($(ids.list).clientHeight / (kind === 'like' ? 25 : 29))));
    const pages = Math.max(1, Math.ceil(ordered.length / pageSize));
    queuePage = Math.max(0, Math.min(queuePage, pages - 1));
    queuePages[kind] = queuePage;
    const list = $(ids.list);
    const visible = ordered.slice(queuePage * pageSize, queuePage * pageSize + pageSize);
    const visibleIds = new Set(visible.map(entry => entry.id));
    for (const row of [...list.children]) {
      if (row.classList.contains('queue-empty')) { row.remove(); continue; }
      if (visibleIds.has(row.dataset.id) || row.classList.contains('leaving')) continue;
      row.classList.add('leaving');
      setTimeout(() => { row.remove(); if (!list.children.length) renderQueue(kind === 'clear' ? lastSnapshot?.clearQueue || [] : lastSnapshot?.queue || [], kind); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180);
    }
    const icons = { queued: 'clock-countdown', sending: 'paper-plane-tilt', pending: 'hourglass-medium', confirmed: 'check-circle', already: 'checks', error: 'warning-circle', cancelled: 'stop-circle' };
    for (const [index, entry] of visible.entries()) {
      let row = [...list.children].find(element => element.dataset.id === entry.id && !element.classList.contains('leaving'));
      if (!row) {
        row = document.createElement('li'); row.dataset.id = entry.id;
        const title = document.createElement('span'); title.className = 'queue-label'; title.dir = 'auto';
        const status = document.createElement('span'); status.className = 'queue-icon';
        row.append(title, status);
      }
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
      const title = row.querySelector('.queue-label'); title.textContent = typeof entry.label === 'string' && entry.label.trim() ? entry.label : I.t('queue_no_description'); title.title = title.textContent;
      const status = row.querySelector('.queue-icon');
      const description = I.t('queue_' + (entry.phase in icons ? entry.phase : 'queued'));
      if (row.dataset.phase !== entry.phase) {
        status.innerHTML = iconMarkup(icons[entry.phase] || icons.queued);
        row.dataset.phase = entry.phase;
      }
      status.setAttribute('role', 'img'); status.setAttribute('aria-label', description); status.title = description;
    }
    if (!visible.length && !list.children.length) { const row = document.createElement('li'); row.className = 'queue-empty'; row.textContent = I.t(ids.empty); list.append(row); }
    text(ids.count, ordered.length ? ordered.length + ' · ' + (queuePage + 1) + '/' + pages : '0');
    $(ids.prev).disabled = queuePage === 0;
    $(ids.next).disabled = queuePage + 1 === pages;
  }
  for (const [kind, prev, next, key] of [['like', 'queuePrev', 'queueNext', 'queue'], ['clear', 'clearQueuePrev', 'clearQueueNext', 'clearQueue']]) {
    $(prev).addEventListener('click', () => { queuePages[kind]--; renderQueue(lastSnapshot?.[key] || [], kind); });
    $(next).addEventListener('click', () => { queuePages[kind]++; renderQueue(lastSnapshot?.[key] || [], kind); });
  }
  let compactRequested = false;
  function setCompact(compact) {
    compactRequested = compact;
    document.documentElement.classList.toggle('compact', compact);
    $('compactToggle').innerHTML = iconMarkup(compact ? 'arrows-out-simple' : 'arrows-in-simple') + '<span>' + I.t(compact ? 'full_mode' : 'compact_mode') + '</span>';
    if (lastSnapshot) requestAnimationFrame(() => {
      renderQueue(lastSnapshot.queue || []);
      renderQueue(lastSnapshot.clearQueue || [], 'clear');
    });
  }
  $('compactToggle').addEventListener('click', event => {
    compactRequested = !compactRequested;
    const compact = compactRequested;
    const commit = () => { setCompact(compact); chrome.storage.local.set({ popupCompact: compact }); };
    if (window.__PURE_DEMO_TRANSITION__) window.__PURE_DEMO_TRANSITION__(commit, event);
    else commit();
  });
  chrome.storage.local.get(['popupCompact'], data => setCompact(data.popupCompact === true));

  function syncSliders() {
    for (const [number, range] of Object.entries(sliders)) {
      $(range).value = Math.min(2000, Number($(number).value) || 0);
      document.querySelectorAll('[data-for="' + number + '"] button').forEach(button => {
        const active = Number(button.dataset.ms) === Number($(number).value);
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      });
    }
  }
  for (const [number, range] of Object.entries(sliders)) {
    $(range).addEventListener('input', () => { $(number).value = $(range).value; syncSliders(); });
    $(range).addEventListener('change', saveCfg);
    $(number).addEventListener('input', syncSliders);
  }
  document.querySelectorAll('.quick-values button').forEach(button => button.addEventListener('click', () => {
    $(button.parentElement.dataset.for).value = button.dataset.ms;
    saveCfg();
  }));
  if (window.gsap && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    gsap.from('.hero h1', { y: 10, opacity: 0, duration: .25, ease: 'power2.out' });
    gsap.from('.settings-group', { x: 4, stagger: .02, duration: .15, ease: 'power2.out' });
  }

  connectStatusStream();
  sendToTab({ cmd: 'getStatus' }).then((st) => { if (st) render(st); else renderNoFeed(); });
  setInterval(() => sendToTab({ cmd: 'getStatus' }).then((st) => st && render(st)), 10000);
  setInterval(() => renderLiveClock(Date.now()), 100);
})();

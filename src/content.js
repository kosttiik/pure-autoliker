/*
 * Pure Auto-Liker — engine (isolated content-script world).
 * Runs on pure.app/app/*, controlled by the popup via messages.
 */
(function () {
  const SEL = (window.__PURE && window.__PURE.SEL) || {};
  const I18N = window.__PURE_I18N || { lang: 'en', t: (k) => k, locationLabel: (k) => k };
  const LOG = '[PureLiker]';

  const PURE = window.__PURE;
  const DEFAULTS = PURE.defaults;

  const STATUS_KEYS = new Set([
    'running', 'paused', 'statusText', 'currentMode', 'phase', 'attempt',
    'lastEvent', 'lastError', 'filterNote', 'lastLike', 'startedAt'
  ]);
  let statusSeq = 0;
  let statusPublishTimer = null;
  let lastPublishedStatus = '';
  let phaseStartedAt = Date.now();
  let nextActionAt = null;
  let waitKind = null;
  let lastEventAt = null;

  const state = new Proxy({
    running: false,
    runMode: 'likes', clearCount: 0,
    paused: false,
    runToken: 0,
    diagnostics: { attachMs: 0, actualIntervalMs: null, actualScrollIntervalMs: null, waitReason: null },
    gen: 0,                    // run generation: a new Start invalidates any older loop
    statusText: I18N.t('status_stopped'),
    currentMode: null,
    liked: new Map(),          // id -> like timestamp (epoch ms)
    lastLike: null,            // last CDP Network result
    phase: 'stopped',
    attempt: null,
    pending: new Map(),       // request-seen attempts awaiting their final HTTP result
    uncertainIds: new Set(), // sent without a final answer; reserve daily-limit capacity
    handledIds: new Set(),    // terminal outcomes in this run; blocks a stale SVG from being clicked twice
    lastEvent: null,
    dryRunSeen: new Set(),
    queue: new Map(), clearQueue: new Map(), clearAttempt: null, clearHandledIds: new Set(),
    cfg: Object.assign({}, DEFAULTS),
    counters: { session: 0, today: 0, total: 0, day: todayStr() },
    startedAt: null,
    filterNote: null,          // {ok, text} — outcome of the location filter attempt
    lastError: null
  }, {
    set(target, key, value) {
      const changed = target[key] !== value;
      target[key] = value;
      if (changed && key === 'phase') phaseStartedAt = Date.now();
      if (key === 'lastEvent') {
        lastEventAt = value ? Date.now() : null;
        if (!changed && value) queueStatusPublish();
      }
      if (changed && STATUS_KEYS.has(key)) queueStatusPublish();
      return true;
    }
  });

  function queueStatusPublish(immediate) {
    if (immediate) {
      if (statusPublishTimer) { clearTimeout(statusPublishTimer); statusPublishTimer = null; }
      publishStatus();
      return;
    }
    if (statusPublishTimer) return;
    statusPublishTimer = setTimeout(() => {
      statusPublishTimer = null;
      publishStatus();
    }, 45);
  }

  function setWait(ms, kind) {
    const duration = Math.max(0, Number(ms) || 0);
    waitKind = kind || null;
    nextActionAt = duration > 0 ? Date.now() + duration : null;
    queueStatusPublish(true);
  }

  function clearWait() {
    if (nextActionAt == null && waitKind == null) return;
    nextActionAt = null;
    waitKind = null;
    queueStatusPublish(true);
  }

  function todayStr() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  let lastLikeStart = null;
  let lastScrollStart = null;
  const pendingSleeps = new Set();
  function sleep(ms) {
    return new Promise((resolve) => {
      const item = { timer: null, resolve };
      item.timer = setTimeout(() => {
        pendingSleeps.delete(item);
        resolve();
      }, Math.max(0, Number(ms) || 0));
      pendingSleeps.add(item);
    });
  }
  function cancelSleeps() {
    for (const item of pendingSleeps) {
      clearTimeout(item.timer);
      if (item.finish) item.finish(); else item.resolve();
    }
    pendingSleeps.clear();
  }

  const changeWaiters = new Set();
  function wakeEngine() { for (const finish of [...changeWaiters]) finish(); }
  function waitForChange(timeoutMs = 15000, ready = () => true) {
    return new Promise(resolve => {
      const item = { timer: null, finish: null };
      const check = () => { if (ready()) finish(); };
      const observer = new MutationObserver(check);
      const finish = () => {
        clearTimeout(item.timer);
        observer.disconnect();
        document.removeEventListener('scroll', check, true);
        pendingSleeps.delete(item);
        changeWaiters.delete(check);
        resolve();
      };
      item.finish = finish;
      observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      item.timer = setTimeout(finish, timeoutMs);
      pendingSleeps.add(item);
      changeWaiters.add(check);
      document.addEventListener('scroll', check, { capture: true, passive: true });
    });
  }

  async function waitPace(kind, myGen) {
    const last = kind === 'scroll' ? lastScrollStart : lastLikeStart;
    const interval = kind === 'scroll' ? state.cfg.scrollIntervalMs : state.cfg.intervalMs;
    let remaining;
    while (engineAlive(myGen) && (remaining = PURE.paceRemaining(last, interval, performance.now())) > 0) {
      state.phase = kind === 'scroll' ? 'scrolling' : 'waiting_pace';
      state.statusText = I18N.t(kind === 'scroll' ? 'status_scroll' : 'status_waiting');
      state.diagnostics.waitReason = kind;
      setWait(remaining, kind);
      await sleep(remaining);
    }
    clearWait();
    return engineAlive(myGen);
  }

  // Likes on Pure expire exactly 24h after being set — the profile can be liked
  // again after that, so entries are only treated as "liked" within the TTL.
  let likedPersistTimer = null;
  function persistLikedSoon() {
    if (likedPersistTimer) return;
    likedPersistTimer = setTimeout(() => {
      likedPersistTimer = null;
      const cleaned = PURE.cleanLikedCache(Object.fromEntries(state.liked));
      state.liked = new Map(Object.entries(cleaned));
      chrome.storage.local.set({ likedMapV3: cleaned, storageSchemaVersion: 3 });
    }, 1000);
  }

  function markLiked(id, outcome) {
    if (!id) return;
    state.liked.set(id, { ts: Date.now(), outcome: outcome || 'confirmed' });
    persistLikedSoon();
  }

  function updateQueue(target, phase, queue = state.queue) {
    const id = typeof target === 'string' ? target : target.id;
    const previous = queue.get(id);
    const summary = typeof target === 'object' ? PURE.profileSummary(target.root) : null;
    const terminal = ['confirmed', 'already', 'error', 'cancelled'].includes(phase);
    queue.set(id, {
      id, label: (summary?.description ? [summary.icon, summary.description].filter(Boolean).join(' ').slice(0, 512) : previous?.label || I18N.t('queue_no_description')),
      phase, updatedAt: Date.now(), terminal
    });
    const completed = [...queue.values()].filter(item => item.terminal);
    for (const item of completed.slice(0, queue === state.queue ? -12 : -4)) queue.delete(item.id);
    queueStatusPublish();
    if (terminal) {
      const entry = queue.get(id);
      setTimeout(() => { if (queue.get(id) === entry) { queue.delete(id); queueStatusPublish(); } }, queue === state.queue ? 5000 : 1800);
    }
  }

  // Notification backgrounds are shared by Pure's match and "already liked"
  // banners. Only exact text is accepted as an already-liked signal.
  let lastAlreadyToastTs = 0;
  const textPhrases = (key, fallback) => (SEL.text && SEL.text[key]) || fallback;
  function nodeText(node) { return String((node && node.textContent) || '').replace(/\s+/g, ' ').trim(); }
  function textMatches(node, phrases) {
    const text = nodeText(node);
    return phrases.some((phrase) => phrase && text.indexOf(phrase) !== -1);
  }
  function visiblePhrase(phrases) {
    return Array.from(document.querySelectorAll('body *')).some((node) => {
      if (!node || node.children.length > 8 || !textMatches(node, phrases)) return false;
      const r = node.getBoundingClientRect();
      const cs = getComputedStyle(node);
      const opacity = Number(cs.opacity);
      return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
        r.left < window.innerWidth && r.top < window.innerHeight &&
        cs.visibility !== 'hidden' && cs.display !== 'none' &&
        (!Number.isFinite(opacity) || opacity > 0.05) && cs.pointerEvents !== 'none';
    });
  }
  function matchBannerVisible() {
    const phrases = textPhrases('matchPhrases', ['ЭТО МЭТЧ!', 'Чувства взаимны', 'ЛАВИНА МЭТЧЕЙ', 'IT’S A MATCH!', "IT'S A MATCH!", 'Like is mutual.', 'IT’S A MULTIMATCH']);
    return visiblePhrase(phrases);
  }
  function startToastObserver() {
    const phrases = textPhrases('alreadyLikedPhrases', ['Лайк уже был!', 'Лайк уже был', 'Already liked', 'Like already sent']);
    const matches = textPhrases('matchPhrases', ['ЭТО МЭТЧ!', 'Чувства взаимны', 'ЛАВИНА МЭТЧЕЙ', 'IT’S A MATCH!', "IT'S A MATCH!", 'Like is mutual.', 'IT’S A MULTIMATCH']);
    try {
      const obs = new MutationObserver((muts) => {
        for (const m of muts) {
          const nodes = Array.from(m.addedNodes || []);
          if (m.type === 'characterData' && m.target && m.target.parentElement) nodes.push(m.target.parentElement);
          for (const node of nodes) {
            if (node.nodeType !== 1) continue;
            if (textMatches(node, matches)) continue;
            if (textMatches(node, phrases)) lastAlreadyToastTs = Date.now();
          }
        }
      });
      obs.observe(document.body, { childList: true, characterData: true, subtree: true });
    } catch (e) { console.warn(LOG, 'toast observer failed', e); }
  }

  // Pure rejects clicks with isTrusted=false, so all clicks go through the
  // background worker as CDP Input.dispatchMouseEvent (chrome.debugger).
  async function trustedClickAt(element, expected, myGen = state.gen) {
    if (!engineAlive(myGen)) return { ok: false, error: 'cancelled' };
    const elementKey = expected && expected.cardId ? null : 'p-' + myGen + '-' + Math.random().toString(36).slice(2);
    if (elementKey) element.setAttribute('data-pure-input', elementKey);
    const runToken = state.runToken;
    try {
      return await new Promise(resolve => {
        chrome.runtime.sendMessage({ cmd: 'trustedClick', runToken, expected: expected || { elementKey } }, response => {
          const error = chrome.runtime.lastError;
          resolve(error ? { ok: false, error: error.message } : response || { ok: false, error: I18N.t('err_noresp') });
        });
      });
    } finally { if (elementKey) element.removeAttribute('data-pure-input'); }
  }

  async function hoverTrusted(element, myGen) {
    if (!engineAlive(myGen) || !element) return false;
    const elementKey = 'h-' + myGen + '-' + Math.random().toString(36).slice(2);
    element.setAttribute('data-pure-input', elementKey);
    try {
      return await new Promise(resolve => chrome.runtime.sendMessage({ cmd: 'trustedHover', runToken: state.runToken, expected: { elementKey } }, response => { if (!response?.ok) console.warn(LOG, 'hover response', response?.error || chrome.runtime.lastError?.message || 'no response'); resolve(!!response?.ok); }));
    } finally { element.removeAttribute('data-pure-input'); }
  }

  function detachDebugger() {
    try { chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'detachDebugger', paused: state.paused }, () => void chrome.runtime.lastError); } catch (e) {}
  }

  // Programmatic scrollTop doesn't wake the virtualized feed's lazy loading —
  // only a trusted wheel event does.
  function trustedWheel(x, y, deltaY, expected) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'trustedWheel', x, y, deltaY, expected: expected || {} }, (resp) => {
          void chrome.runtime.lastError; resolve(resp || { ok: false });
        });
      } catch (e) { resolve({ ok: false, error: String(e) }); }
    });
  }

  // Pure's React inputs ignore synthetic input events the same way they ignore
  // synthetic clicks — city search typing must go through CDP Input.insertText.
  function trustedType(text, myGen = state.gen) {
    if (!engineAlive(myGen)) return Promise.resolve({ ok: false, error: 'cancelled' });
    const active = document.activeElement;
    const gate = genericInteractionGate(active);
    if (!gate.ok) return Promise.resolve({ ok: false, blocked: true, error: gate.reason });
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'trustedType', text }, (resp) => {
          void chrome.runtime.lastError; resolve(resp || { ok: false });
        });
      } catch (e) { resolve({ ok: false, error: String(e) }); }
    });
  }

  function trustedKey(key, myGen = state.gen) {
    if (!engineAlive(myGen)) return Promise.resolve({ ok: false, error: 'cancelled' });
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'trustedKey', key }, (resp) => {
          void chrome.runtime.lastError; resolve(resp || { ok: false });
        });
      } catch (e) { resolve({ ok: false, error: String(e) }); }
    });
  }

  function updateBadge() {
    try {
      const text = state.running && state.counters.session > 0 ? String(state.counters.session) : '';
      chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'badge', text }, () => void chrome.runtime.lastError);
    } catch (e) {}
  }

  async function clickTrusted(el, myGen = state.gen) {
    if (!el) return { ok: false, error: I18N.t('err_noelem') };
    // Scroll only when off-screen — coordinates are taken right before the CDP click.
    if (!isInViewport(el)) {
      try { el.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (e) {}
      await waitForChange(60);
    }
    const gate = genericInteractionGate(el);
    if (!gate.ok) return { ok: false, blocked: true, error: gate.reason };
    return await trustedClickAt(el, null, myGen);
  }

  function feedDiag() {
    const list = document.querySelector(SEL.feedListSelector);
    const scope = list;
    if (!scope) return 'container=NO buttons=0 with-svg=0 unliked-hearts=0 liked=0';
    const btns = scope.querySelectorAll('button');
    let likeable = 0, liked = 0, withSvg = 0;
    for (const b of btns) {
      if (b.querySelector('svg path')) withSvg++;
      if (isLikeButton(b)) likeable++; else if (isLikedHeart(b)) liked++;
    }
    return 'container=yes' +
           ' buttons=' + btns.length + ' with-svg=' + withSvg +
           ' unliked-hearts=' + likeable + ' liked=' + liked;
  }

  function captchaVisible() {
    const ifr = document.querySelector('iframe[src*="recaptcha"][title*="challenge"], iframe[title*="recaptcha"]');
    if (!ifr) return false;
    const r = ifr.getBoundingClientRect();
    return r.width > 10 && r.height > 10 && ifr.offsetParent !== null;
  }

  function autoPause(reason) {
    state.paused = true;
    state.running = false;
    state.phase = 'paused';
    state.statusText = I18N.t('status_pause_prefix') + reason;
    state.lastEvent = reason;
    clearWait();
    cancelSleeps();
    console.warn(LOG, 'auto-pause:', reason);
  }

  function pathStartsWithAny(d, prefixes) {
    if (!d) return false;
    const t = d.trim();
    return prefixes.some((p) => t.indexOf(p) === 0);
  }

  // Like state is distinguished by the heart's SVG path, not by color/class:
  // unliked = outline heart, liked = a different "comet tail" path.
  function isLikeButton(btn) {
    const paths = btn.querySelectorAll('svg path');
    for (const p of paths) {
      const d = p.getAttribute('d') || '';
      if (pathStartsWithAny(d, SEL.likeHeartPathPrefixes)) return true;
      if (pathStartsWithAny(d, SEL.nonLikePathPrefixes)) return false;
    }
    return false;
  }

  function isLikedHeart(btn) {
    const paths = btn.querySelectorAll('svg path');
    for (const p of paths) {
      const d = p.getAttribute('d') || '';
      if (pathStartsWithAny(d, SEL.likedHeartPathPrefixes)) return true;
    }
    return false;
  }

  function cardInfo(btn) { return PURE.cardInfo(btn, SEL); }

  // All not-yet-liked heart buttons currently in the actual feed only.
  function findLikeTargets(includeOffscreen) {
    const list = document.querySelector(SEL.feedListSelector);
    if (!list) return [];
    const out = [];
    const buttons = list.querySelectorAll('button');
    for (const btn of buttons) {
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
      const info = cardInfo(btn);
      if (!info) continue;
      if ([...state.pending.values()].some((item) => item.id === info.id)) continue;
      if (state.handledIds.has(info.id)) continue;
      if (state.cfg.dryRun && state.dryRunSeen.has(info.id)) continue;
      if (isLikedHeart(btn)) {
        // A visually liked heart is enough to skip this mounted card. Do not
        // write it to the persistent cache during a scan: only a network
        // response or an explicit "already liked" toast may create `already`.
        continue;
      }
      // The virtualized list can keep future cards mounted below the viewport.
      // Never wait on an off-screen heart: let runPass advance the real feed
      // scroller and re-scan after Pure mounts the next visible cards.
      if (!includeOffscreen && !isInViewport(btn)) continue;
      if (!isLikeButton(btn)) continue;
      out.push({ btn, id: info.id, root: info.root });
    }
    return out;
  }

  async function revealTarget(target, myGen) {
    const sc = getScroller();
    const gate = scrollGate(sc);
    if (!gate.ok || !target || !target.btn || !target.btn.isConnected) return false;
    try {
      target.btn.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' });
      await Promise.resolve();
    } catch (e) { return false; }
    if (!engineAlive(myGen)) return false;
    // Pure may recycle the button while scrollIntoView is settling. Refresh
    // by card id before deciding that the target disappeared.
    const fresh = findLikeTargets(true).find((item) => item.id === target.id);
    if (fresh) {
      target.btn = fresh.btn;
      target.root = fresh.root;
      return isInViewport(target.btn) && isLikeButton(target.btn);
    }
    return false;
  }

  function nearestTarget(targets) {
    const list = document.querySelector(SEL.feedListSelector);
    if (!list || !targets.length) return null;
    const r = list.getBoundingClientRect();
    const center = r.top + r.height / 2;
    return targets.slice().sort((a, b) => {
      const ar = a.btn.getBoundingClientRect(), br = b.btn.getBoundingClientRect();
      return Math.abs(ar.top + ar.height / 2 - center) - Math.abs(br.top + br.height / 2 - center);
    })[0] || null;
  }

  function isInViewport(el) {
    try {
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight;
      return r.width > 0 && r.height > 0 && r.top >= 4 && r.bottom <= vh - 4;
    } catch (e) { return false; }
  }

  function pointInsideElement(el, x, y) {
    try {
      const hit = document.elementFromPoint(x, y);
      return !!hit && (hit === el || el.contains(hit));
    } catch (e) { return false; }
  }

  function genericInteractionGate(el) {
    if (captchaVisible()) return { ok: false, reason: 'captcha' };
    if (!el || !el.isConnected || !hasVisibleRect(el)) return { ok: false, reason: 'element-gone' };
    const r = el.getBoundingClientRect();
    if (!pointInsideElement(el, r.left + r.width / 2, r.top + r.height / 2)) return { ok: false, reason: 'covered' };
    return { ok: true };
  }

  function hasVisibleRect(el) {
    try {
      const r = el.getBoundingClientRect();
      const w = window.innerWidth || document.documentElement.clientWidth;
      const h = window.innerHeight || document.documentElement.clientHeight;
      return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < w && r.top < h;
    } catch (e) { return false; }
  }

  function interactionGate(target) {
    if (captchaVisible()) return { ok: false, reason: 'captcha' };
    const list = document.querySelector(SEL.feedListSelector);
    if (!list || !hasVisibleRect(list)) return { ok: false, reason: 'feed-hidden' };
    if (!target || !target.btn || !target.btn.isConnected) return { ok: false, reason: 'card-gone' };
    if (target.btn.disabled || target.btn.getAttribute('aria-disabled') === 'true') return { ok: false, reason: 'disabled' };
    if (!list.contains(target.btn)) return { ok: false, reason: 'wrong-card' };
    if (!isInViewport(target.btn) || !isLikeButton(target.btn) || isLikedHeart(target.btn)) return { ok: false, reason: 'heart-changed' };
    const r = target.btn.getBoundingClientRect();
    if (!pointInsideElement(target.btn, r.left + r.width / 2, r.top + r.height / 2)) return { ok: false, reason: 'covered' };
    const current = cardInfo(target.btn);
    if (!current || current.id !== target.id) return { ok: false, reason: 'wrong-card' };
    return { ok: true };
  }

  function scrollGate(sc) {
    if (captchaVisible()) return { ok: false, reason: 'captcha' };
    if (!sc || !hasVisibleRect(sc)) return { ok: false, reason: 'feed-hidden' };
    const r = sc.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height, window.innerHeight) / 2);
    if (!hit || !(hit === sc || sc.contains(hit))) return { ok: false, reason: 'scroller-covered' };
    return { ok: true };
  }

  function chatVisible() {
    const path = location.pathname;
    return /\/(?:chat|chats|messenger)(?:\/|$)/i.test(path) ||
      Array.from(document.querySelectorAll(SEL.chatSelector)).some(hasVisibleRect);
  }

  async function restoreFeed(myGen) {
    if (!chatVisible()) return true;
    state.phase = 'recovering_chat';
    state.statusText = I18N.t('status_return_feed');
    state.diagnostics.waitReason = 'chat';
    await trustedKey('Escape', myGen);
    if (!engineAlive(myGen)) return false;
    if (!chatVisible()) return true;
    const close = Array.from(document.querySelectorAll(SEL.chatCloseSelector)).find(hasVisibleRect);
    const feedLink = Array.from(document.querySelectorAll('a[href]')).find(a => /\/app\/(?:ru|en)\/feed\/?$/.test(a.getAttribute('href') || '') && hasVisibleRect(a));
    const control = close || PURE.chatBackdrop() || feedLink;
    if (control) await clickTrusted(control, myGen);
    const deadline = performance.now() + 3000;
    while (engineAlive(myGen) && chatVisible() && performance.now() < deadline) await waitForChange(deadline - performance.now());
    if (!engineAlive(myGen)) return false;
    if (chatVisible()) { autoPause(I18N.t('err_return_feed')); state.lastError = I18N.t('err_return_feed'); return false; }
    return true;
  }

  async function waitForInteractionGate(target, timeoutMs, myGen) {
    const deadline = performance.now() + timeoutMs;
    while (engineAlive(myGen)) {
      if (!(await restoreFeed(myGen))) return { ok: false, reason: 'chat' };
      const fresh = findLikeTargets(true).find(item => item.id === target.id);
      if (fresh) { target.btn = fresh.btn; target.root = fresh.root; }
      const gate = interactionGate(target);
      if (gate.ok) { clearWait(); state.diagnostics.waitReason = null; return gate; }
      if (['card-gone', 'heart-changed', 'wrong-card', 'element-gone', 'disabled'].includes(gate.reason)) return { ...gate, rescan: true };
      if (gate.reason === 'captcha') return gate;
      state.phase = 'waiting_overlay';
      const banner = gate.reason === 'covered' && matchBannerVisible();
      state.statusText = I18N.t(banner ? 'event_wait_banner' : 'status_target_covered');
      state.diagnostics.waitReason = banner ? 'notification' : gate.reason;
      // Notifications expire by themselves. Never click them or time out a normal match.
      if (!banner && performance.now() >= deadline) return { ...gate, rescan: true };
      await waitForChange(banner ? 15000 : Math.max(0, deadline - performance.now()));
    }
    return { ok: false, reason: 'cancelled' };
  }

  function highlight(root, btn) {
    try {
      const t = btn || root;
      const old = t.style.outline;
      t.style.outline = '3px solid #c83e2c';
      t.style.outlineOffset = '2px';
      setTimeout(() => { t.style.outline = old; }, 900);
    } catch (e) {}
  }

  // The virtualized feed scrolls inside a nested overflow:auto div, not the
  // document: explicit selector → closest scrollable ancestor of the list.
  function getScroller() {
    const explicit = document.querySelector(SEL.scrollContainerSelector);
    if (explicit && explicit.scrollHeight > explicit.clientHeight + 20) return explicit;

    const list = document.querySelector(SEL.feedListSelector);
    let el = list;
    while (el && el !== document.body) {
      try {
        const oy = getComputedStyle(el).overflowY;
        if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') &&
            el.scrollHeight > el.clientHeight + 20) return el;
      } catch (e) {}
      el = el.parentElement;
    }
    return explicit && explicit.scrollHeight > explicit.clientHeight + 20 ? explicit : null;
  }

  function cardIds() {
    return Array.from(document.querySelectorAll('[id^="' + SEL.announcementIdPrefix + '"]')).map((e) => e.id);
  }

  function observedCardPitch() {
    const tops = Array.from(document.querySelectorAll('[id^="' + SEL.announcementIdPrefix + '"]'))
      .map((el) => Math.round(el.getBoundingClientRect().top))
      .filter((top) => Number.isFinite(top))
      .sort((a, b) => a - b);
    const unique = [];
    for (const top of tops) if (!unique.length || top - unique[unique.length - 1] > 18) unique.push(top);
    const diffs = unique.slice(1).map((top, i) => top - unique[i]).filter((diff) => diff > 40 && diff < 1200);
    if (!diffs.length) return 462;
    diffs.sort((a, b) => a - b);
    return diffs[Math.floor(diffs.length / 2)] || 462;
  }

  // Advance the feed downwards and force lazy loading. Progress is measured by
  // scroll offset / height growth / card-set change, so the engine can't stall.
  async function advanceFeed(aggressive, myGen) {
    if (!(await waitPace('scroll', myGen))) return false;
    const sc = getScroller();
    const scrollCheck = scrollGate(sc);
    if (!scrollCheck.ok) {
      if (scrollCheck.reason === 'match-banner') state.lastEvent = I18N.t('event_wait_banner');
      else state.lastEvent = I18N.t('event_covered');
      await waitForChange(1000);
      return false;
    }
    const beforeTop = sc.scrollTop;
    const beforeH = sc.scrollHeight;
    const before = cardIds();
    const beforeKey = before.length + '|' + (before[before.length - 1] || '');
    const atBottom = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4;
    // Cards are roughly 460 px apart while the live viewport is ~740 px high.
    // Move by less than half a card pitch. Pure virtualizes cards aggressively,
    // so a full-viewport wheel can move a heart through its only mounted window.
    const hard = aggressive || atBottom;
    const pitch = observedCardPitch();
    const viewportStep = Math.max(160, Math.round(sc.clientHeight * (hard ? 0.30 : 0.26)));
    const step = Math.max(120, Math.min(viewportStep, Math.floor(pitch * 0.44)));

    let cx, cy;
    try {
      const r = sc.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        cx = Math.round(r.left + r.width / 2);
        cy = Math.round(r.top + Math.min(r.height, window.innerHeight) / 2);
      }
    } catch (e) {}
    if (cx == null) return false;

    const progressed = () => sc.scrollTop - beforeTop > 4 || sc.scrollHeight > beforeH + 8 || cardIds().join('|') !== before.join('|');
    const settled = waitForChange(250, progressed);
    const scrollStarted = performance.now();
    state.diagnostics.actualScrollIntervalMs = lastScrollStart == null ? null : Math.round(scrollStarted - lastScrollStart);
    lastScrollStart = scrollStarted;
    const wheel = await trustedWheel(cx, cy, step, { feed: true });
    if (!wheel || !wheel.ok || !engineAlive(myGen)) return false;
    // Acknowledging a wheel event does not mean scrolling has painted yet.
    await settled;
    if (!engineAlive(myGen)) return false;

    const after = cardIds();
    const afterKey = after.length + '|' + (after[after.length - 1] || '');
    const grew = sc.scrollHeight > beforeH + 8;
    const moved = sc.scrollTop - beforeTop > 4;
    const cardsChanged = afterKey !== beforeKey;
    return grew || moved || cardsChanged;
  }

  async function waitFeedRerender(timeoutMs, myGen) {
    const deadline = performance.now() + timeoutMs;
    while (engineAlive(myGen) && !findLikeTargets(true).length && performance.now() < deadline) await waitForChange(deadline - performance.now());
  }

  // styled-components class hashes change with every Pure release, so the primary
  // anchor is the branded SVG "blob" every chip is drawn with (its path is stable).
  // Class selectors are a fallback only.
  function findFilterChips() {
    const scope = document.querySelector(SEL.filterBarSelector) || document;
    const chips = [];
    const pref = SEL.chipBlobPathPrefix;
    if (pref) {
      for (const p of scope.querySelectorAll('svg path')) {
        const d = (p.getAttribute('d') || '').trim();
        if (d.indexOf(pref) !== 0) continue;
        // Chip structure: <div chip> <span><svg blob/></span> <div label/> </div>
        const holder = p.closest('span');
        const chip = holder && holder.parentElement;
        if (chip && (chip.textContent || '').trim() && chips.indexOf(chip) === -1) chips.push(chip);
      }
    }
    if (chips.length) return chips;
    return Array.from(scope.querySelectorAll(SEL.filterChipSelector));
  }

  function findChipByLabels(labels) {
    for (const c of findFilterChips()) {
      const t = (c.textContent || '').trim();
      for (const lab of labels) { if (lab && t.indexOf(lab) !== -1) return c; }
    }
    return null;
  }

  // Location chip detection order: country-flag img (data:image → a city is
  // selected) → known labels → first chip (location is always first on Pure).
  function findLocationChip() {
    const chips = findFilterChips();
    for (const c of chips) {
      const img = c.querySelector('img');
      if (img && (img.getAttribute('src') || '').indexOf('data:image') === 0) return c;
    }
    return findChipByLabels(SEL.text.locationLabels || []) || chips[0] || null;
  }

  // Root of the open location panel. Options must be searched ONLY inside it:
  // after a filter change the option text may also appear in the feed, and a
  // page-wide match would send the click into a profile card.
  // The panel is NOT mounted in a portal root, and its classes are hashed, so
  // the anchor is structural: the panel always carries a search input — climb
  // from it to the container that also holds the options list.
  function popupRoot() {
    const inputs = document.querySelectorAll('input[type="search"], input[type="text"], input:not([type])');
    for (const inp of inputs) {
      if (!inp.offsetParent) continue; // hidden
      let el = inp;
      for (let i = 0; i < 5 && el.parentElement && el.parentElement !== document.body; i++) {
        el = el.parentElement;
        if (el.querySelector(SEL.feedListSelector)) break; // climbed out of the panel
        for (const child of el.children) {
          if (child.contains(inp)) continue;
          if ((child.textContent || '').trim() && child.children.length > 0) return el;
        }
      }
    }
    for (const s of (SEL.portalRoots || [])) {
      const el = document.querySelector(s);
      if (el && el.childElementCount > 0 && (el.textContent || '').trim()) return el;
    }
    const anyOpt = document.querySelector(SEL.popupOptionSelector);
    if (anyOpt) {
      let el = anyOpt;
      for (let i = 0; i < 6 && el.parentElement && el.parentElement !== document.body; i++) el = el.parentElement;
      return el;
    }
    return null;
  }

  function popupIsOpen() { return !!popupRoot(); }

  function findPopupOption(label) {
    const direct = document.querySelectorAll(SEL.popupOptionSelector);
    for (const o of direct) {
      const span = o.querySelector('span');
      const t = ((span ? span.textContent : o.textContent) || '').trim();
      if (t === label || t.indexOf(label) === 0) return o;
    }
    const root = popupRoot();
    if (!root) return null;
    let best = null;
    for (const el of root.querySelectorAll('div,span,li,button,label,p')) {
      const t = (el.textContent || '').trim();
      if ((t === label || t.indexOf(label) === 0) && t.length < label.length + 14) {
        if (!best || (el.textContent || '').length < (best.textContent || '').length) best = el;
      }
    }
    return best;
  }

  // Loose match for city search results: popup element whose text starts with
  // the typed prefix (case-insensitive).
  function fuzzyPopupOption(label) {
    const root = popupRoot();
    if (!root) return null;
    const needle = label.trim().toLowerCase().slice(0, 4);
    if (!needle) return null;
    let best = null;
    for (const el of root.querySelectorAll('div,span,li,button,label,p')) {
      if (el.querySelector('input')) continue;
      const t = (el.textContent || '').trim();
      if (t && t.length < 48 && t.toLowerCase().indexOf(needle) === 0) {
        if (!best || t.length < (best.textContent || '').trim().length) best = el;
      }
    }
    return best;
  }

  function popupSearchInput() {
    const root = popupRoot();
    if (!root) return null;
    return root.querySelector('input[type="search"], input[type="text"], input:not([type])');
  }

  async function waitForOptions(timeoutMs, myGen) {
    const t0 = Date.now();
    while (engineAlive(myGen) && Date.now() - t0 < timeoutMs) {
      if (document.querySelector(SEL.popupOptionSelector) || popupIsOpen()) return true;
      await waitForChange(Math.max(0, timeoutMs - (Date.now() - t0)));
    }
    return false;
  }

  // Close via Escape, then the panel's back button — never an "outside" click:
  // screen center could land on a feed card and open a profile.
  async function closePopups(myGen) {
    if (!popupIsOpen()) return;
    await trustedKey('Escape', myGen);

    for (let i = 0; i < 5 && engineAlive(myGen) && popupIsOpen(); i++) await waitForChange(120);
    if (popupIsOpen()) {
      const root = popupRoot();
      const back = root && root.querySelector('button');
      if (back) await clickTrusted(back, myGen);
      for (let i = 0; i < 10 && engineAlive(myGen) && popupIsOpen(); i++) await waitForChange(120);
    }
  }

  async function openChipMenu(chip, what, myGen) {
    await closePopups(myGen);
    await clickTrusted(chip, myGen);
    if (!(await waitForOptions(3000, myGen))) { console.warn(LOG, what + ' popup did not open'); return false; }

    return true;
  }

  // Set the location (distance or city). If the popup has no ready-made option
  // (arbitrary city), type into its search field and pick a result. The final
  // chip text is re-checked to verify the selection actually applied.
  async function setLocationFilter(label, myGen) {
    const chip = findLocationChip();
    if (!chip) {
      state.filterNote = { ok: false, text: I18N.t('note_nochip') };
      console.warn(LOG, state.filterNote.text);
      return false;
    }
    if ((chip.textContent || '').indexOf(label) !== -1) {
      state.filterNote = { ok: true, text: I18N.t('note_location', { label }) };
      return true;
    }
    state.phase = 'setting_location';
    state.statusText = I18N.t('status_set_location', { label });
    if (!(await openChipMenu(chip, 'location', myGen))) {
      state.filterNote = { ok: false, text: I18N.t('note_nopopup') };
      return false;
    }

    let opt = findPopupOption(label);
    if (!opt) {
      const input = popupSearchInput();
      if (input) {
        await clickTrusted(input, myGen);

        await trustedType(label, myGen);
        const deadline = performance.now() + 3000;
        while (engineAlive(myGen) && !(opt = findPopupOption(label) || fuzzyPopupOption(label)) && performance.now() < deadline) await waitForChange(deadline - performance.now());
      }
    }
    if (!opt) {
      state.filterNote = { ok: false, text: I18N.t('note_nooption', { label }) };
      console.warn(LOG, state.filterNote.text);
      await closePopups(myGen);
      return false;
    }

    await clickTrusted(opt, myGen);

    await closePopups(myGen);
    await waitFeedRerender(4000, myGen);

    const now = findLocationChip();
    const ok = !!now && (now.textContent || '').indexOf(label) !== -1;
    state.filterNote = ok
      ? { ok: true, text: I18N.t('note_location', { label }) }
      : { ok: false, text: I18N.t('note_unconfirmed', { text: (((now && now.textContent) || '?').trim()) }) };
    console.log(LOG, state.filterNote.text);
    return ok;
  }

  async function applyFilters(myGen) {
    state.filterNote = null;
    if (!state.cfg.autoFilters) return true;
    state.phase = 'setting_location';
    try {
      let want = state.cfg.distance;
      if (want === 'custom') want = (state.cfg.customCity || '').trim();
      // Neutral keys map to the site's locale-specific label; legacy configs
      // with raw labels pass through locationLabel() unchanged.
      else if (want && want !== 'keep') want = I18N.locationLabel(want);
      if (want && want !== 'keep') return await setLocationFilter(want, myGen);
      return true;
    } catch (e) {
      console.warn(LOG, 'applyFilters error', e);
      state.filterNote = { ok: false, text: I18N.t('note_filter_error') };
      return false;
    }
  }

  const attemptWaiters = new Map();
  function armAttempt(attemptId, cardId, kind = 'like') {
    let resolveReady;
    const ready = new Promise((resolve) => { resolveReady = resolve; });
    let resolveRequest;
    const request = new Promise((resolve) => { resolveRequest = resolve; });
    const result = new Promise((resolve) => {
      const waiter = { resolve, resolveRequest, kind, requestSeen: false, noRequestTimer: null, timer: null };
      attemptWaiters.set(attemptId, waiter);
      try {
        chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'attempt.arm', attemptId, cardId, kind }, (resp) => {
          const error = chrome.runtime.lastError;
          const ok = !error && !!(resp && resp.ok !== false);
          if (ok && attemptWaiters.has(attemptId)) {
            waiter.timer = setTimeout(() => {
              attemptWaiters.delete(attemptId);
              waiter.resolveRequest({ phase: 'timeout', status: 0 });
              resolve({ phase: 'timeout', status: 0 });
            }, kind === 'unblock' ? 20000 : 300000);
            waiter.noRequestTimer = setTimeout(() => {
              if (!waiter.requestSeen && attemptWaiters.has(attemptId)) {
                clearTimeout(waiter.timer);
                attemptWaiters.delete(attemptId);
                waiter.resolveRequest({ phase: 'no_request', status: 0 });
                resolve({ phase: 'no_request', status: 0 });
              }
            }, 10000);
          }
          resolveReady(ok);
        });
      } catch (e) {
        resolveReady(false);
        clearTimeout(waiter.timer);
        clearTimeout(waiter.noRequestTimer);
        attemptWaiters.delete(attemptId);
        resolveRequest({ phase: 'network_error', status: 0, errorText: String(e) });
        resolve({ phase: 'network_error', status: 0, errorText: String(e) });
      }
    });
    return { ready, request, result };
  }

  function cancelAttempt(attemptId) {
    const waiter = attemptWaiters.get(attemptId);
    if (waiter) {
      clearTimeout(waiter.timer);
      clearTimeout(waiter.noRequestTimer);
      attemptWaiters.delete(attemptId);
      waiter.resolveRequest({ phase: 'cancelled', status: 0 });
      waiter.resolve({ phase: 'cancelled', status: 0 });
    }
    try { chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'attempt.cancel', attemptId }, () => void chrome.runtime.lastError); } catch (e) {}
  }

  function finishAttempt(message) {
    const waiter = attemptWaiters.get(message.attemptId);
    if (!waiter) return;
    if (message.phase === 'request_pending') {
      waiter.requestSeen = true;
      clearTimeout(waiter.noRequestTimer);
      clearTimeout(waiter.timer);
      waiter.timer = setTimeout(() => finishAttempt({ attemptId: message.attemptId, phase: 'timeout', status: 0 }), waiter.kind === 'unblock' ? 20000 : 300000);
      waiter.resolveRequest(message);
      return;
    }
    clearTimeout(waiter.timer);
    clearTimeout(waiter.noRequestTimer);
    attemptWaiters.delete(message.attemptId);
    if (!waiter.requestSeen) waiter.resolveRequest(message);
    waiter.resolve(message);
  }

  const MAX_PENDING_REQUESTS = 32;
  const MAX_TRACKED_REQUESTS = 256;

  function activeRequests() {
    return [...state.pending.values()].filter(item => !item.slow).length;
  }

  function deferUnconfirmed(target) {
    state.handledIds.add(target.id);
    state.uncertainIds.add(target.id);
    updateQueue(target, 'error');
    state.lastEvent = I18N.t('event_unconfirmed_continue');
    state.lastError = null;
  }
  function watchPendingAttempt(attemptId, target, result, myGen) {
    const pending = { id: target.id, startedAt: Date.now(), slow: false };
    state.pending.set(attemptId, pending);
    // A slow server must not occupy all active slots indefinitely. Keep its
    // correlation and daily-limit reservation while other profiles proceed.
    const slowTimer = setTimeout(() => { pending.slow = true; wakeEngine(); }, 30000);
    queueStatusPublish(true);
    result.then((outcome) => {
      clearTimeout(slowTimer);
      state.pending.delete(attemptId);
      wakeEngine();
      queueStatusPublish(true);
      // A Stop or a newer Start invalidates this watcher. Its late network
      // response must not mutate the next run's counters or dedupe set.
      if (state.gen !== myGen || !state.running || state.paused) return;
      if (outcome.phase === 'confirmed') {
        updateQueue(target, 'confirmed');
        state.handledIds.add(target.id);
        markLiked(target.id, 'confirmed');
        bumpCounters();
        state.phase = 'confirmed';
        state.statusText = I18N.t('status_confirmed');
        state.lastEvent = I18N.t('event_confirmed');
        console.log(LOG, 'confirmed id=', target.id, 'status=', outcome.status);
        return;
      }
      const alreadyPhrases = textPhrases('alreadyLikedPhrases', ['Лайк уже был!', 'Лайк уже был', 'Already liked', 'Like already sent']);
      if (outcome.phase !== 'blocked' && ![401, 403, 429].includes(Number(outcome.status)) && (outcome.phase === 'already' || visiblePhrase(alreadyPhrases))) {
        updateQueue(target, 'already');
        state.handledIds.add(target.id);
        markLiked(target.id, 'already');
        state.phase = 'already';
        state.statusText = I18N.t('status_already');
        state.lastEvent = I18N.t('event_already');
        return;
      }
      if (state.gen !== myGen || !state.running || state.paused) return;
      if (outcome.phase === 'blocked' || [401, 403, 429].indexOf(Number(outcome.status)) !== -1) {
        updateQueue(target, 'error');
        const reason = I18N.t('err_blocked', { status: outcome.status || '?' });
        autoPause(reason);
        state.lastError = reason;
        return;
      }
      deferUnconfirmed(target);
    }).catch(() => {
      clearTimeout(slowTimer);
      state.pending.delete(attemptId);
      wakeEngine();
      queueStatusPublish(true);
      if (state.gen === myGen && state.running && !state.paused) {
        deferUnconfirmed(target);
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.cmd) return;
    if (msg.cmd === 'network.likeResult') {
      if (msg.runToken !== state.runToken || !state.running) return;
      state.lastLike = Object.assign({ ts: Date.now() }, msg);
      if (msg.phase === 'request_pending') {
        if (state.runMode === 'clear' && state.clearAttempt?.attemptId === msg.attemptId) updateQueue(state.clearAttempt.id, 'pending', state.clearQueue);
        state.phase = 'request_pending';
        state.statusText = I18N.t('status_confirming');
        state.lastEvent = I18N.t('event_request_pending');
        clearWait();
      }
      finishAttempt(msg);
      return;
    }
    if (msg.cmd === 'debuggerLost') {
      if (msg.runToken !== state.runToken) return;
      if (!state.running || state.paused) return;
      state.diagnostics.waitReason = 'connection';
      state.statusText = I18N.t('status_reconnecting');
      state.lastEvent = msg.error || I18N.t('status_reconnecting');
      queueStatusPublish(true);
      return;
    }
    if (msg.cmd === 'debuggerRestored' && msg.runToken === state.runToken && state.running && !state.paused) {
      state.diagnostics.attachMs = msg.attachMs;
      state.diagnostics.waitReason = null;
      state.statusText = I18N.t('status_search');
      state.lastError = null;
      wakeEngine();
      queueStatusPublish(true);
    }
  });

  // Check-without-clicks diagnostics: what distinguishes a liked button from an unliked one.
  function heartDiag(btn) {
    const svg = btn.querySelector('svg');
    const path = svg && svg.querySelector('path');
    const g = (el) => { try { return getComputedStyle(el); } catch (e) { return {}; } };
    const csb = g(btn), css = svg ? g(svg) : {}, csp = path ? g(path) : {};
    return {
      disabled: btn.disabled,
      ariaPressed: btn.getAttribute('aria-pressed'),
      ariaDisabled: btn.getAttribute('aria-disabled'),
      btnColor: csb.color, btnOpacity: csb.opacity,
      svgFill: css.fill, pathFill: csp.fill, pathColor: csp.color,
      btnClass: btn.className
    };
  }

  async function likeOne(target, myGen) {
    if (state.cfg.dryRun) {
      state.dryRunSeen.add(target.id);
      highlight(target.root, target.btn);
      state.phase = 'dry_run';
      state.statusText = I18N.t('status_dryrun');
      state.lastEvent = I18N.t('event_dry_run');
      console.log(LOG, '[DRY-RUN] heart id=', target.id, heartDiag(target.btn));
      return true;
    }

    // The current SVG state wins over the historical cache. A profile can be
    // unliked manually after a previous run; in that case send one fresh
    // attempt and let Pure return either 2xx or an explicit already-liked
    // outcome instead of silently skipping it.
    if (isLikedHeart(target.btn) || !isLikeButton(target.btn)) {
      state.phase = 'already';
      state.statusText = I18N.t('status_already');
      state.lastEvent = I18N.t('event_already');
      return true;
    }

    for (let attemptNo = 0; attemptNo < 2; attemptNo++) {
      while ((activeRequests() >= MAX_PENDING_REQUESTS || state.pending.size >= MAX_TRACKED_REQUESTS) && engineAlive(myGen)) {
        state.diagnostics.waitReason = 'network';
        state.phase = 'request_pending';
        state.statusText = I18N.t('status_confirming');
        await waitForChange(8500);
      }
      if (!engineAlive(myGen)) return false;
      if (attemptNo > 0) {
        state.phase = 'retry_wait';
        state.statusText = I18N.t('status_retrying');
        state.lastEvent = I18N.t('event_retry');
        if (!(await waitPace('like', myGen))) return false;
        if (!engineAlive(myGen)) return false;
        const fresh = findLikeTargets().find((item) => item.id === target.id);
        if (!fresh) {
          deferUnconfirmed(target);
          return true;
        }
        target = fresh;
      }

      updateQueue(target, 'queued');
      if (!(await waitPace('like', myGen))) return false;
      const gate = await waitForInteractionGate(target, 15000, myGen);
      if (!engineAlive(myGen)) return false;
      if (!gate.ok) {
        if (gate.rescan) { state.queue.delete(target.id); queueStatusPublish(); return true; }
        if (gate.reason === 'chat') return false;
        updateQueue(target, 'error');
        const reason = gate.reason === 'captcha' ? I18N.t('err_captcha') : I18N.t('err_interaction_blocked');
        autoPause(reason);
        state.lastError = reason;
        return false;
      }

      highlight(target.root, target.btn);
      const attemptId = 'a-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
      lastAlreadyToastTs = 0;
      state.attempt = { id: attemptId, cardId: target.id, number: attemptNo + 1 };
      const armed = armAttempt(attemptId, target.id);
      const ready = await armed.ready;
      if (!engineAlive(myGen)) { cancelAttempt(attemptId); return false; }
      if (!ready) {
        cancelAttempt(attemptId);
        deferUnconfirmed(target);
        return true;
      }
      updateQueue(target, 'sending');
      const click = await trustedClickAt(target.btn, { cardId: target.id }, myGen);
      if (click && click.ok) {
        const started = performance.now() - (click.ageMs || 0);
        state.diagnostics.actualIntervalMs = lastLikeStart == null ? null : Math.round(started - lastLikeStart);
        lastLikeStart = started;
        state.diagnostics.waitReason = null;
      }
      if (!engineAlive(myGen)) return false;
      if (!click || !click.ok) {
        updateQueue(target, 'error');
        cancelAttempt(attemptId);
        if (click && click.blocked && attemptNo === 0) continue;
        if (click && click.blocked) { state.queue.delete(target.id); return true; }
        deferUnconfirmed(target);
        return true;
      }

      const requestState = await armed.request;
      if (requestState.phase === 'request_pending') {
        updateQueue(target, 'pending');
        const pendingId = attemptId;
        state.attempt = null;
        watchPendingAttempt(pendingId, target, armed.result, myGen);
        return true;
      }

      const outcome = await armed.result;
      state.attempt = null;
      if (!engineAlive(myGen)) return false;
      if (outcome.phase === 'confirmed') {
        updateQueue(target, 'confirmed');
        state.handledIds.add(target.id);
        markLiked(target.id, 'confirmed');
        bumpCounters();
        state.phase = 'confirmed';
        state.statusText = I18N.t('status_confirmed');
        state.lastEvent = I18N.t('event_confirmed');
        console.log(LOG, 'confirmed id=', target.id, 'status=', outcome.status);
        return true;
      }
      const alreadyPhrases = textPhrases('alreadyLikedPhrases', ['Лайк уже был!', 'Лайк уже был', 'Already liked', 'Like already sent']);
      if (outcome.phase !== 'blocked' && ![401, 403, 429].includes(Number(outcome.status)) && (outcome.phase === 'already' || lastAlreadyToastTs > Date.now() - 8500 || visiblePhrase(alreadyPhrases))) {
        updateQueue(target, 'already');
        state.handledIds.add(target.id);
        markLiked(target.id, 'already');
        state.phase = 'already';
        state.statusText = I18N.t('status_already');
        state.lastEvent = I18N.t('event_already');
        return true;
      }
      if (outcome.phase === 'blocked' || [401, 403, 429].indexOf(Number(outcome.status)) !== -1) {
        updateQueue(target, 'error');
        const reason = I18N.t('err_blocked', { status: outcome.status || '?' });
        autoPause(reason);
        state.lastError = reason;
        return false;
      }
      deferUnconfirmed(target);
      return true;
    }
    deferUnconfirmed(target);
    return true;
  }

  function bumpCounters() {
    if (state.counters.day !== todayStr()) { state.counters.day = todayStr(); state.counters.today = 0; }
    state.counters.session++;
    state.counters.today++;
    state.counters.total++;
    persistCounters();
    updateBadge();
    queueStatusPublish(true);
  }

  function capReached() {
    const cap = state.cfg.dailyCap | 0;
    if (!cap) return false;
    if (state.counters.day !== todayStr()) return false;
    return state.counters.today + state.pending.size + state.uncertainIds.size >= cap;
  }

  function modeLabel() {
    const d = state.cfg.distance;
    if (d === 'custom') return (state.cfg.customCity || '').trim() || I18N.t('mode_current');
    if (d && d !== 'keep') return I18N.locationLabel(d);
    return I18N.t('mode_current');
  }

  async function runPass(myGen) {
    state.currentMode = modeLabel();

    // Let the feed load, especially right after a filter change.
    state.phase = 'searching';
    state.statusText = I18N.t('status_search');
    console.log(LOG, 'pass started |', feedDiag());

    let stuck = 0;
    const STUCK_LIMIT = 60;
    while (engineAlive(myGen)) {
      if (captchaVisible()) { autoPause(I18N.t('err_captcha')); break; }
      if (capReached()) {
        if (state.pending.size) { state.phase = 'request_pending'; state.diagnostics.waitReason = 'network'; await waitForChange(8500); continue; }
        state.phase = 'cap_reached'; state.statusText = I18N.t(state.uncertainIds.size ? 'status_cap_uncertain' : 'status_cap'); state.running = false; clearWait(); break;
      }

      if (!(await restoreFeed(myGen))) break;
      const targets = findLikeTargets();
      if (targets.length === 0) {
        const mounted = findLikeTargets(true);
        const nearest = nearestTarget(mounted);
        if (nearest && await revealTarget(nearest, myGen)) continue;
        const progressed = await advanceFeed(stuck >= 3, myGen);
        if (progressed) {
          stuck = 0;
          continue;
        }
        // No progress: keep rescanning on a short interval — this also picks up
        // the user's manual scrolling and late lazy loads.
        stuck++;
        state.phase = 'searching';
        state.statusText = I18N.t('status_search_new');
        state.diagnostics.waitReason = 'feed';
        await waitForChange(1000);
        clearWait();
        if (stuck >= STUCK_LIMIT) {
          console.log(LOG, 'feed not growing for ~1min, re-entering |', feedDiag());
          break; // runEngine re-enters; the engine keeps running
        }
        continue;
      }
      stuck = 0;

      const t = targets[0];
      state.phase = 'clicking';
      state.statusText = I18N.t('status_like');
      try {
        await likeOne(t, myGen);
      } catch (e) {
        console.warn(LOG, 'like error', e);
        if (engineAlive(myGen)) deferUnconfirmed(t);
      }
      if (!engineAlive(myGen)) break;


    }
  }

  function engineAlive(myGen) { return state.running && !state.paused && state.gen === myGen; }

  async function runEngine(resume = false) {
    cancelSleeps();
    // Start/resume is a fresh pass. Do not let a request from an invalidated
    // generation keep its card hidden in the new scan.
    cancelAllAttempts();
    const myGen = ++state.gen;
    state.running = true;
    state.runMode = 'likes';
    state.paused = false;
    state.phase = 'starting';
    state.lastError = null;
    state.lastEvent = null;
    state.dryRunSeen.clear();
    if (!resume) {
      state.queue.clear();
      state.handledIds.clear();
      state.uncertainIds.clear();
      state.counters.session = 0;
      state.startedAt = Date.now();
      lastLikeStart = null;
      lastScrollStart = null;
    }
    state.statusText = I18N.t('status_starting');
    updateBadge();
    console.log(LOG, 'engine started, gen=', myGen, '|', feedDiag());

    if (!(await applyFilters(myGen))) {
      if (!engineAlive(myGen)) return;
      const reason = (state.filterNote && state.filterNote.text) || I18N.t('note_filter_error');
      autoPause(reason);
      state.lastError = reason;
      detachDebugger();
      updateBadge();
      return;
    }

    if (!engineAlive(myGen)) return;

    // Never stops on its own: when the feed is exhausted, take a short breath
    // and re-enter — new profiles may appear.
    let idleCycles = 0;
    while (engineAlive(myGen)) {
      const before = state.counters.session;
      await runPass(myGen);
      if (!engineAlive(myGen)) break;

      if (state.counters.session === before) {
        idleCycles++;
        console.log(LOG, 'pass with no new likes, re-entering, idle=', idleCycles);
        state.phase = 'searching';
        state.diagnostics.waitReason = 'feed';
        await waitForChange(1000);
        clearWait();
      } else {
        idleCycles = 0;
      }
    }

    if (state.gen === myGen) {   // only the latest run may clean up shared state
      state.running = false;
      if (state.paused) state.phase = 'paused';
      else if (state.phase !== 'cap_reached') state.phase = 'stopped';
      state.currentMode = null;
      if (state.paused) {
        for (const pending of state.pending.values()) {
          state.uncertainIds.add(pending.id);
          state.handledIds.add(pending.id);
        }
      }
      cancelAllAttempts();
      clearWait();
      detachDebugger();
      updateBadge();
      console.log(LOG, 'engine stopped. Session total:', state.counters.session);
    }
  }

  const clearLabels = {
    casual: ['Без обязательств', 'No strings attached'],
    serious: ['Всё серьёзно', 'Something serious'],
    virtual: ['Вирт', 'Virtual'],
    everything: ['Всё, везде и сразу', 'Everything, everywhere all at once']
  };
  function onBlocklist() {
    return Array.from(document.querySelectorAll('span')).some(span => /^(Блоклист|Blocklist|Block list)$/i.test((span.textContent || '').trim()) &&
      span.parentElement?.parentElement?.querySelector('button svg path[d^="' + SEL.blocklistClosePathPrefix + '"]'));
  }
  async function openBlocklist(myGen) {
    if (onBlocklist()) return true;
    const findProfile = () => Array.from(document.querySelectorAll('a')).find(el => /^(ПРОФИЛЬ|PROFILE)$/i.test((el.textContent || '').trim()) && hasVisibleRect(el));
    const findView = () => {
      const label = Array.from(document.querySelectorAll('span')).find(el => /^(Блоклист|Blocklist|Block list)$/i.test((el.textContent || '').trim()) && el.parentElement?.tagName === 'P' && hasVisibleRect(el));
      return label?.parentElement?.parentElement?.querySelector('button');
    };
    const waitFor = async (find, timeout = 6000) => {
      const deadline = Date.now() + timeout;
      while (engineAlive(myGen) && Date.now() < deadline) {
        const element = find();
        if (element) return element;
        await waitForChange(250);
      }
      return null;
    };
    const clickWhenReady = async find => {
      for (let i = 0; i < 30 && engineAlive(myGen); i++) {
        const element = find();
        if (!element) { await sleep(200); continue; }
        const result = await clickTrusted(element, myGen);
        if (result.ok) return true;
        if (!result.blocked || !['covered', 'element-gone', 'offscreen'].includes(result.error)) return false;
        await sleep(200);
      }
      return false;
    };
    let button = findView();
    if (!button) {
      let profile = findProfile();
      if (!profile) {
        const menu = Array.from(document.querySelectorAll('button')).find(btn => Array.from(btn.querySelectorAll('svg path')).some(path => (path.getAttribute('d') || '').startsWith(SEL.menuPathPrefix)) && hasVisibleRect(btn));
        if (!menu || !(await clickTrusted(menu, myGen)).ok) return false;
        profile = await waitFor(findProfile);
      }
      if (!profile || !(await clickWhenReady(findProfile))) return false;
      button = await waitFor(findView);
    }
    if (!button || !(await clickWhenReady(findView))) return false;
    return !!(await waitFor(() => onBlocklist() && document.querySelector(SEL.feedListSelector), 10000));
  }
  function clearTargets() {
    const list = document.querySelector(SEL.feedListSelector);
    if (!list) return [];
    return Array.from(list.querySelectorAll('button')).filter(btn => isInViewport(btn) &&
      Array.from(btn.querySelectorAll('svg path')).some(path => (path.getAttribute('d') || '').startsWith(SEL.unblockPathPrefix)))
      .map(btn => ({ btn, info: cardInfo(btn) })).filter(item => item.info && !state.clearHandledIds.has(item.info.id));
  }
  function clearChipCount(chip) {
    const spans = Array.from(chip.querySelectorAll('span')).filter(span => !span.closest('[coords]') && !span.children.length);
    const count = spans.map(span => (span.textContent || '').trim()).find(text => /^[2-4]$/.test(text));
    if (count) return Number(count);
    return Array.from(chip.querySelectorAll('img')).some(img => !img.closest('[coords]')) ? 1 : 0;
  }
  async function setClearCategories(categories, myGen) {
    const desired = categories.length === 4 ? [] : categories;
    for (let attempt = 0; attempt < 6 && engineAlive(myGen); attempt++) {
      const chip = findFilterChips()[1];
      if (!chip) return false;
      const count = clearChipCount(chip);
      if (!count && !desired.length) return true;
      let rows = Array.from(chip.querySelectorAll('[coords] > div'));
      if (rows.length !== 4) {
        let hovered = false;
        for (let i = 0; i < 12 && engineAlive(myGen) && !hovered; i++) {
          hovered = await hoverTrusted(chip, myGen);
          if (!hovered) await sleep(500);
        }
        if (!hovered) return false;
        await waitForChange(250);
        rows = Array.from(chip.querySelectorAll('[coords] > div'));
      }
      if (rows.length !== 4) return false;
      const options = rows.map(row => {
        const key = Object.keys(clearLabels).find(name => clearLabels[name].includes((row.textContent || '').trim()));
        const style = getComputedStyle(row);
        return { key, row, selected: /bold/i.test(style.fontFamily) || Number(style.fontWeight) >= 600 };
      });
      if (new Set(options.map(option => option.key)).size !== 4 || options.some(option => !option.key) || options.filter(option => option.selected).length !== count) return false;
      const change = options.find(option => option.selected !== desired.includes(option.key));
      if (!change) return true;
      if (!(await clickTrusted(change.row, myGen)).ok) return false;
      await sleep(1200);
    }
    return false;
  }
  async function runClear(categories) {
    cancelSleeps(); cancelAllAttempts();
    const myGen = ++state.gen;
    state.running = true; state.paused = false; state.runMode = 'clear'; state.clearCount = 0;
    state.phase = 'starting'; state.statusText = I18N.t('clear_running'); state.lastError = null;
    if (!onBlocklist()) state.clearHandledIds.clear();
    state.clearQueue.clear(); state.clearAttempt = null; state.startedAt = Date.now();
    try {
      if (!(await openBlocklist(myGen))) throw new Error('clear_open_error');
      {
        if (!engineAlive(myGen) || !onBlocklist()) throw new Error('clear_closed');
        if (!(await setClearCategories(categories, myGen))) throw new Error('clear_filter_error');
        await sleep(1500);
        let idle = 0;
        while (engineAlive(myGen)) {
          if (!onBlocklist()) throw new Error('clear_closed');
          const targets = clearTargets();
          for (const item of targets) if (!state.clearQueue.has(item.info.id)) updateQueue({ id: item.info.id, root: item.info.root }, 'queued', state.clearQueue);
          const target = targets[0];
          if (target) {
            const id = target.info.id, attemptId = 'unblock-' + myGen + '-' + id;
            state.clearAttempt = { id, attemptId };
            updateQueue(id, 'sending', state.clearQueue);
            const attempt = armAttempt(attemptId, id, 'unblock');
            if (!(await attempt.ready)) { updateQueue(id, 'error', state.clearQueue); throw new Error('clear_request_error'); }
            const clicked = await trustedClickAt(target.btn, { unblockCardId: id }, myGen);
            if (!clicked.ok) { cancelAttempt(attemptId); updateQueue(id, 'error', state.clearQueue); throw new Error('clear_click_error'); }
            const outcome = await attempt.result;
            if (!engineAlive(myGen)) return;
            state.clearAttempt = null;
            if (outcome.phase !== 'confirmed') { updateQueue(id, 'error', state.clearQueue); throw new Error('clear_request_error'); }
            updateQueue(id, 'confirmed', state.clearQueue);
            state.clearHandledIds.add(id); state.clearCount++; state.lastEvent = I18N.t('clear_count', { count: state.clearCount });
            queueStatusPublish(true); idle = 0;
            await sleep(Math.max(600, state.cfg.intervalMs));
            continue;
          }
          const sc = getScroller();
          if (!sc || sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) {
            await sleep(1500);
            if (clearTargets().length) continue;
            const current = getScroller();
            if (!current || current.scrollTop + current.clientHeight >= current.scrollHeight - 4) {
              const list = document.querySelector(SEL.feedListSelector);
              if (list && Array.from(list.querySelectorAll('button')).some(btn => Array.from(btn.querySelectorAll('svg path')).some(path => (path.getAttribute('d') || '').startsWith(SEL.unblockPathPrefix)) && !state.clearHandledIds.has(cardInfo(btn)?.id))) throw new Error('clear_scroll_error');
              break;
            }
          }
          if (!(await advanceFeed(false, myGen))) {
            if (++idle >= 3) throw new Error('clear_scroll_error');
            await sleep(1000);
          } else idle = 0;
        }
      }
      if (engineAlive(myGen)) state.statusText = I18N.t('clear_done');
    } catch (error) {
      if (engineAlive(myGen)) { state.lastError = I18N.t(error.message); state.statusText = state.lastError; }
    } finally {
      if (state.gen === myGen) {
        state.running = false; state.phase = 'stopped'; cancelAllAttempts(); clearWait();
        queueStatusPublish(true); detachDebugger();
      }
    }
  }

  function loadCfg() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['cfg', 'counters', 'likedMapV3', 'likedMap', 'likedIds', 'storageSchemaVersion'], (data) => {
        state.cfg = PURE.normalizeConfig(data.cfg);
        if (data.counters) {
          const count = value => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
          state.counters.total = count(data.counters.total);
          if (data.counters.day === todayStr()) {
            state.counters.today = count(data.counters.today);
            state.counters.day = data.counters.day;
          }
        }
        const cleaned = PURE.cleanLikedCache(data.likedMapV3 || data.likedMap || {});
        state.liked = new Map(Object.entries(cleaned));
        chrome.storage.local.set({ likedMapV3: cleaned, storageSchemaVersion: 3, cfg: state.cfg });
        chrome.storage.local.remove(['likedMap', 'likedIds']);

        resolve();
      });
    });
  }
  function persistCounters() {
    chrome.storage.local.set({ counters: { today: state.counters.today, day: state.counters.day, total: state.counters.total } });
  }

  function statusPayload() {
    return {
      runToken: state.runToken,
      diagnostics: { ...state.diagnostics },
      queue: [...state.queue.values()],
      clearQueue: [...state.clearQueue.values()],
      seq: statusSeq,
      updatedAt: Date.now(),
      phaseStartedAt,
      nextActionAt,
      lastEventAt,
      waitKind,
      running: state.running,
      runMode: state.runMode, clearCount: state.clearCount,
      onBlocklist: onBlocklist(),
      paused: state.paused,
      statusText: state.statusText,
      currentMode: state.currentMode,
      session: state.counters.session,
      today: state.counters.today,
      total: state.counters.total,
      startedAt: state.startedAt,
      filterNote: state.filterNote,
      lastError: state.lastError,
      lastHttpStatus: state.lastLike ? Number(state.lastLike.status) || 0 : 0,
      phase: state.phase,
      attempt: state.attempt ? { number: state.attempt.number } : null,
      pending: state.pending.size,
      reservedIds: [...state.uncertainIds, ...Array.from(state.pending.values(), item => item.id)],
      lastEvent: state.lastEvent,
      onFeed: !!document.querySelector(SEL.feedListSelector)
    };
  }

  function publishStatus() {
    const snapshot = statusPayload();
    const signature = JSON.stringify(snapshot, (key, value) => (key === 'updatedAt' || key === 'seq') ? undefined : value);
    if (signature === lastPublishedStatus) return;
    lastPublishedStatus = signature;
    snapshot.seq = ++statusSeq;
    snapshot.updatedAt = Date.now();
    try {
      chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'status.update', snapshot }, () => void chrome.runtime.lastError);
    } catch (e) {}
  }

  function cancelAllAttempts() {
    for (const [id, waiter] of attemptWaiters) {
      clearTimeout(waiter.timer);
      clearTimeout(waiter.noRequestTimer);
      waiter.resolveRequest({ phase: 'cancelled', status: 0 });
      waiter.resolve({ phase: 'cancelled', status: 0 });
      try { chrome.runtime.sendMessage({ runToken: state.runToken, cmd: 'attempt.cancel', attemptId: id }, () => void chrome.runtime.lastError); } catch (e) {}
    }
    attemptWaiters.clear();
    state.pending.clear();
    for (const queue of [state.queue, state.clearQueue]) for (const entry of [...queue.values()]) if (!entry.terminal) updateQueue(entry.id, 'cancelled', queue);
    state.clearAttempt = null;
    state.attempt = null;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.cmd) return;
    if (msg.cmd === 'clear.start') {
      initialized.then(() => {
        if (msg.runToken < state.runToken) { sendResponse(statusPayload()); return; }
        state.runToken = msg.runToken;
        state.diagnostics.attachMs = msg.attachMs;
        state.cfg = PURE.normalizeConfig(msg.cfg);
        runClear(msg.categories);
        sendResponse(statusPayload());
      });
      return true;
    }
    if (msg.cmd === 'start') {
      initialized.then(() => {
        if (msg.runToken < state.runToken) { sendResponse(statusPayload()); return; }
        state.runToken = msg.runToken;
        state.diagnostics.attachMs = msg.attachMs;
        if (msg.cfg) state.cfg = PURE.normalizeConfig(msg.cfg);
        if (msg.restore) {
          state.counters.session = msg.restore.session;
          state.startedAt = msg.restore.startedAt;
          // The old document can no longer resolve its in-flight confirmations.
          for (const id of msg.restore.reservedIds || []) {
            state.handledIds.add(id);
            state.uncertainIds.add(id);
          }
          for (const id of msg.restore.completedIds || []) state.handledIds.add(id);
        }
        runEngine(!!msg.restore);
        sendResponse(statusPayload());
      });
      return true;
    }
    if (msg.cmd === 'stop') {
      state.gen++;            // invalidate the active loop — it exits at the next check
      state.running = false; state.paused = false;
      state.phase = 'stopped';
      state.statusText = I18N.t('status_stopped'); state.currentMode = null;
      clearWait();
      cancelSleeps();
      cancelAllAttempts();
      detachDebugger();
      updateBadge();
      sendResponse(statusPayload());
      return;
    }
    if (msg.cmd === 'resume') {
      if (!state.paused) { sendResponse(statusPayload()); return; }
      state.runToken = msg.runToken;
      state.diagnostics.attachMs = msg.attachMs;
      if (msg.cfg) state.cfg = PURE.normalizeConfig(msg.cfg);
      runEngine(true);
      sendResponse(statusPayload());
      return;
    }
    if (msg.cmd === 'getStatus') { sendResponse(statusPayload()); return; }
    if (msg.cmd === 'saveCfg') {
      state.cfg = PURE.normalizeConfig(msg.cfg);
      chrome.storage.local.set({ cfg: state.cfg });
      sendResponse({ ok: true });
      return;
    }
  });

  const initialized = loadCfg();
  initialized.then(() => {
    publishStatus();
    if (performance.getEntriesByType?.('navigation')[0]?.type !== 'reload') return;
    const ready = () => {
      if (state.runToken || onBlocklist()) return true;
      if (!document.querySelector(SEL.feedListSelector)) return false;
      chrome.runtime.sendMessage({ cmd: 'feed.reloaded' }, () => void chrome.runtime.lastError);
      return true;
    };
    if (ready()) return;
    const observer = new MutationObserver(() => { if (ready()) observer.disconnect(); });
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 30000);
  });
  startToastObserver();
  console.log(LOG, 'content script loaded on', location.href);
})();

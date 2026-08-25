/*
 * Pure Auto-Liker — engine (isolated content-script world).
 * Runs on pure.app/app/*, controlled by the popup via messages.
 */
(function () {
  const SEL = (window.__PURE && window.__PURE.SEL) || {};
  const I18N = window.__PURE_I18N || { lang: 'en', t: (k) => k, locationLabel: (k) => k };
  const LOG = '[PureLiker]';

  const DEFAULTS = {
    minDelay: 800,
    maxDelay: 1200,
    longPauseEvery: 40,
    longPauseMinMs: 60000,
    longPauseMaxMs: 120000,
    distance: 'keep',          // 'keep', a neutral key (dist_*/city_*), 'custom', or a legacy raw label
    customCity: '',            // used when distance === 'custom'
    autoFilters: true,
    dryRun: false,
    dailyCap: 0,               // 0 = unlimited
    scrollPauseMin: 600,
    scrollPauseMax: 1400,
    maxScrollTries: 15,
    instant: true,
    pacingSchemaVersion: 3,
    scrollPacingConfigured: true
  };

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
    paused: false,
    gen: 0,                    // run generation: a new Start invalidates any older loop
    statusText: I18N.t('status_stopped'),
    currentMode: null,
    liked: new Map(),          // id -> like timestamp (epoch ms)
    lastLike: null,            // last CDP Network result
    phase: 'stopped',
    attempt: null,
    pending: new Map(),       // request-seen attempts awaiting their final HTTP result
    handledIds: new Set(),    // terminal outcomes in this run; blocks a stale SVG from being clicked twice
    lastEvent: null,
    dryRunSeen: new Set(),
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
  function rand(a, b) { return a + Math.random() * (b - a); }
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
      item.resolve();
    }
    pendingSleeps.clear();
  }

  // Likes on Pure expire exactly 24h after being set — the profile can be liked
  // again after that, so entries are only treated as "liked" within the TTL.
  const LIKED_CAP = 5000;
  const LIKE_TTL_MS = 24 * 60 * 60 * 1000;
  let likedPersistTimer = null;

  function likedRecently(id) {
    const value = state.liked.get(id);
    const ts = value && typeof value === 'object' ? value.ts : value;
    return !!ts && (Date.now() - ts) < LIKE_TTL_MS;
  }

  function persistLikedSoon() {
    if (likedPersistTimer) return;
    likedPersistTimer = setTimeout(() => {
      likedPersistTimer = null;
      try {
        const obj = {};
        for (const [id, value] of state.liked) obj[id] = value;
        chrome.storage.local.set({ likedMapV3: obj, storageSchemaVersion: 3 });
      } catch (e) {}
    }, 1000);
  }

  function markLiked(id, outcome) {
    if (!id) return;
    state.liked.set(id, { ts: Date.now(), outcome: outcome || 'confirmed' });
    if (state.liked.size > LIKED_CAP) {
      // Map preserves insertion order — drop the oldest entries.
      const keep = Array.from(state.liked).slice(-LIKED_CAP);
      state.liked = new Map(keep);
    }
    persistLikedSoon();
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
  function trustedClickAt(btn, expected) {
    const r = btn.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ cmd: 'trustedClick', x, y, expected: expected || {} }, (resp) => {
          if (chrome.runtime.lastError) { resolve({ ok: false, error: chrome.runtime.lastError.message }); return; }
          resolve(resp || { ok: false, error: I18N.t('err_noresp') });
        });
      } catch (e) { resolve({ ok: false, error: String(e) }); }
    });
  }

  function detachDebugger() {
    try { chrome.runtime.sendMessage({ cmd: 'detachDebugger' }, () => void chrome.runtime.lastError); } catch (e) {}
  }

  // Programmatic scrollTop doesn't wake the virtualized feed's lazy loading —
  // only a trusted wheel event does.
  function trustedWheel(x, y, deltaY, expected) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ cmd: 'trustedWheel', x, y, deltaY, expected: expected || {} }, (resp) => {
          void chrome.runtime.lastError; resolve(resp || { ok: false });
        });
      } catch (e) { resolve({ ok: false, error: String(e) }); }
    });
  }

  // Pure's React inputs ignore synthetic input events the same way they ignore
  // synthetic clicks — city search typing must go through CDP Input.insertText.
  function trustedType(text) {
    const active = document.activeElement;
    const gate = genericInteractionGate(active);
    if (!gate.ok) return Promise.resolve({ ok: false, blocked: true, error: gate.reason });
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ cmd: 'trustedType', text }, (resp) => {
          void chrome.runtime.lastError; resolve(resp || { ok: false });
        });
      } catch (e) { resolve({ ok: false, error: String(e) }); }
    });
  }

  function trustedKey(key) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ cmd: 'trustedKey', key }, (resp) => {
          void chrome.runtime.lastError; resolve(resp || { ok: false });
        });
      } catch (e) { resolve({ ok: false, error: String(e) }); }
    });
  }

  function updateBadge() {
    try {
      const text = state.running && state.counters.session > 0 ? String(state.counters.session) : '';
      chrome.runtime.sendMessage({ cmd: 'badge', text }, () => void chrome.runtime.lastError);
    } catch (e) {}
  }

  async function clickTrusted(el) {
    if (!el) return { ok: false, error: I18N.t('err_noelem') };
    // Scroll only when off-screen — coordinates are taken right before the CDP click.
    if (!isInViewport(el)) {
      try { el.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (e) {}
      await sleep(60);
    }
    const gate = genericInteractionGate(el);
    if (!gate.ok) return { ok: false, blocked: true, error: gate.reason };
    return await trustedClickAt(el);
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

  function cardInfo(btn) {
    let el = btn;
    while (el && el !== document.body) {
      if (el.querySelector) {
        const ann = el.querySelector('[id^="' + SEL.announcementIdPrefix + '"]');
        if (ann) {
          const id = ann.id.slice(SEL.announcementIdPrefix.length).replace(/-+$/, '');
          return { root: el, id: id || ann.id };
        }
      }
      el = el.parentElement;
    }
    return null;
  }

  // All not-yet-liked heart buttons currently in the actual feed only.
  function findLikeTargets(includeOffscreen) {
    const list = document.querySelector(SEL.feedListSelector);
    if (!list) return [];
    const out = [];
    const buttons = list.querySelectorAll('button');
    for (const btn of buttons) {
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
      await sleep(110);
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
    if (matchBannerVisible()) return { ok: false, reason: 'match-banner' };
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
    if (matchBannerVisible()) return { ok: false, reason: 'match-banner' };
    const list = document.querySelector(SEL.feedListSelector);
    if (!list || !hasVisibleRect(list)) return { ok: false, reason: 'feed-hidden' };
    if (!target || !target.btn || !target.btn.isConnected) return { ok: false, reason: 'card-gone' };
    if (!isInViewport(target.btn) || !isLikeButton(target.btn) || isLikedHeart(target.btn)) return { ok: false, reason: 'heart-changed' };
    const r = target.btn.getBoundingClientRect();
    if (!pointInsideElement(target.btn, r.left + r.width / 2, r.top + r.height / 2)) return { ok: false, reason: 'covered' };
    const current = cardInfo(target.btn);
    if (!current || current.id !== target.id) return { ok: false, reason: 'wrong-card' };
    return { ok: true };
  }

  function scrollGate(sc) {
    if (captchaVisible()) return { ok: false, reason: 'captcha' };
    if (matchBannerVisible()) return { ok: false, reason: 'match-banner' };
    if (!sc || !hasVisibleRect(sc)) return { ok: false, reason: 'feed-hidden' };
    const r = sc.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height, window.innerHeight) / 2);
    if (!hit || !(hit === sc || sc.contains(hit))) return { ok: false, reason: 'scroller-covered' };
    return { ok: true };
  }

  async function waitForInteractionGate(target, timeoutMs, myGen) {
    const started = Date.now();
    let lastReason = 'unknown';
    state.phase = 'waiting_overlay';
    state.statusText = I18N.t('status_overlay');
    setWait(timeoutMs, 'overlay');
    while (engineAlive(myGen) && Date.now() - started < timeoutMs) {
      if (!target.btn || !target.btn.isConnected) {
        const fresh = findLikeTargets(true).find((item) => item.id === target.id);
        if (fresh) {
          target.btn = fresh.btn;
          target.root = fresh.root;
        }
      }
      const gate = interactionGate(target);
      if (gate.ok) {
        await sleep(90);
        const stable = interactionGate(target);
        if (stable.ok) { clearWait(); state.phase = 'clicking'; return stable; }
        lastReason = stable.reason;
      } else {
        lastReason = gate.reason;
        if (gate.reason === 'captcha') break;
      }
      if (lastReason === 'match-banner') state.lastEvent = I18N.t('event_wait_banner');
      else if (lastReason === 'covered' || lastReason === 'scroller-covered') state.lastEvent = I18N.t('event_covered');
      await sleep(70);
    }
    console.warn(LOG, 'interaction gate blocked:', lastReason);
    clearWait();
    return { ok: false, reason: lastReason };
  }

  function highlight(root, btn) {
    try {
      const t = btn || root;
      const old = t.style.outline;
      t.style.outline = '3px solid #ff2d87';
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
  async function advanceFeed(aggressive) {
    const sc = getScroller();
    const scrollCheck = scrollGate(sc);
    if (!scrollCheck.ok) {
      if (scrollCheck.reason === 'match-banner') state.lastEvent = I18N.t('event_wait_banner');
      else state.lastEvent = I18N.t('event_covered');
      await sleep(250);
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

    const wheel = await trustedWheel(cx, cy, step, { feed: true });
    if (!wheel || wheel.blocked) return false;

    // Programmatic fallback only when the trusted wheel did not move the
    // actual list. This keeps lazy loading tied to a real wheel event without
    // applying the delta twice.
    if (sc.scrollTop - beforeTop < 4) {
      try { sc.scrollTop = Math.min(sc.scrollHeight, beforeTop + step); } catch (e) {}
    }
    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) {
      try { sc.scrollTop = sc.scrollHeight; } catch (e) {}
    }

    await sleep(hard ? rand(180, 260) : rand(140, 220));

    const after = cardIds();
    const afterKey = after.length + '|' + (after[after.length - 1] || '');
    const grew = sc.scrollHeight > beforeH + 8;
    const moved = sc.scrollTop - beforeTop > 4;
    const cardsChanged = afterKey !== beforeKey;
    return grew || moved || cardsChanged;
  }

  async function waitFeedRerender(timeoutMs) {
    const list = document.querySelector(SEL.feedListSelector);
    if (!list) { await sleep(1500); return; }
    await new Promise((resolve) => {
      let done = false;
      const obs = new MutationObserver(() => { if (!done) { done = true; obs.disconnect(); resolve(); } });
      obs.observe(list, { childList: true, subtree: true });
      setTimeout(() => { if (!done) { done = true; obs.disconnect(); resolve(); } }, timeoutMs);
    });
    await sleep(800);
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

  async function waitForOptions(timeoutMs) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (document.querySelector(SEL.popupOptionSelector) || popupIsOpen()) return true;
      await sleep(120);
    }
    return false;
  }

  // Close via Escape, then the panel's back button — never an "outside" click:
  // screen center could land on a feed card and open a profile.
  async function closePopups() {
    if (!popupIsOpen()) return;
    await trustedKey('Escape');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    for (let i = 0; i < 5 && popupIsOpen(); i++) await sleep(120);
    if (popupIsOpen()) {
      const root = popupRoot();
      const back = root && root.querySelector('button');
      if (back) await clickTrusted(back);
      for (let i = 0; i < 10 && popupIsOpen(); i++) await sleep(120);
    }
  }

  async function openChipMenu(chip, what) {
    await closePopups();
    await clickTrusted(chip);
    if (!(await waitForOptions(3000))) { console.warn(LOG, what + ' popup did not open'); return false; }
    await sleep(rand(220, 420));
    return true;
  }

  // Set the location (distance or city). If the popup has no ready-made option
  // (arbitrary city), type into its search field and pick a result. The final
  // chip text is re-checked to verify the selection actually applied.
  async function setLocationFilter(label) {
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
    if (!(await openChipMenu(chip, 'location'))) {
      state.filterNote = { ok: false, text: I18N.t('note_nopopup') };
      return false;
    }

    let opt = findPopupOption(label);
    if (!opt) {
      const input = popupSearchInput();
      if (input) {
        await clickTrusted(input);
        await sleep(rand(150, 260));
        await trustedType(label);
        await sleep(rand(800, 1200)); // let search results load
        opt = findPopupOption(label) || fuzzyPopupOption(label);
      }
    }
    if (!opt) {
      state.filterNote = { ok: false, text: I18N.t('note_nooption', { label }) };
      console.warn(LOG, state.filterNote.text);
      await closePopups();
      return false;
    }

    await clickTrusted(opt);
    await sleep(rand(300, 500));
    await closePopups();
    await waitFeedRerender(4000);

    const now = findLocationChip();
    const ok = !!now && (now.textContent || '').indexOf(label) !== -1;
    state.filterNote = ok
      ? { ok: true, text: I18N.t('note_location', { label }) }
      : { ok: false, text: I18N.t('note_unconfirmed', { text: (((now && now.textContent) || '?').trim()) }) };
    console.log(LOG, state.filterNote.text);
    return ok;
  }

  async function applyFilters() {
    state.filterNote = null;
    if (!state.cfg.autoFilters) return true;
    state.phase = 'setting_location';
    try {
      let want = state.cfg.distance;
      if (want === 'custom') want = (state.cfg.customCity || '').trim();
      // Neutral keys map to the site's locale-specific label; legacy configs
      // with raw labels pass through locationLabel() unchanged.
      else if (want && want !== 'keep') want = I18N.locationLabel(want);
      if (want && want !== 'keep') return await setLocationFilter(want);
      return true;
    } catch (e) {
      console.warn(LOG, 'applyFilters error', e);
      state.filterNote = { ok: false, text: I18N.t('note_filter_error') };
      return false;
    }
  }

  const attemptWaiters = new Map();
  function armAttempt(attemptId, cardId) {
    let resolveReady;
    const ready = new Promise((resolve) => { resolveReady = resolve; });
    let resolveRequest;
    const request = new Promise((resolve) => { resolveRequest = resolve; });
    const result = new Promise((resolve) => {
      const waiter = { resolve, resolveRequest, requestSeen: false, noRequestTimer: null, timer: null };
      waiter.timer = setTimeout(() => {
        attemptWaiters.delete(attemptId);
        waiter.resolveRequest({ phase: 'timeout', status: 0 });
        resolve({ phase: 'timeout', status: 0 });
      }, 8500);
      waiter.noRequestTimer = setTimeout(() => {
        if (!waiter.requestSeen && attemptWaiters.has(attemptId)) {
          clearTimeout(waiter.timer);
          attemptWaiters.delete(attemptId);
          waiter.resolveRequest({ phase: 'no_request', status: 0 });
          resolve({ phase: 'no_request', status: 0 });
        }
      }, 1500);
      attemptWaiters.set(attemptId, waiter);
      try {
        chrome.runtime.sendMessage({ cmd: 'attempt.arm', attemptId, cardId }, (resp) => {
          const error = chrome.runtime.lastError;
          resolveReady(!error && !!(resp && resp.ok !== false));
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
    try { chrome.runtime.sendMessage({ cmd: 'attempt.cancel', attemptId }, () => void chrome.runtime.lastError); } catch (e) {}
  }

  function finishAttempt(message) {
    const waiter = attemptWaiters.get(message.attemptId);
    if (!waiter) return;
    if (message.phase === 'request_pending') {
      waiter.requestSeen = true;
      clearTimeout(waiter.noRequestTimer);
      waiter.resolveRequest(message);
      return;
    }
    clearTimeout(waiter.timer);
    clearTimeout(waiter.noRequestTimer);
    attemptWaiters.delete(message.attemptId);
    if (!waiter.requestSeen) waiter.resolveRequest(message);
    waiter.resolve(message);
  }

  const MAX_PENDING_REQUESTS = 2;
  function watchPendingAttempt(attemptId, target, result, myGen) {
    state.pending.set(attemptId, { id: target.id, startedAt: Date.now() });
    queueStatusPublish(true);
    result.then((outcome) => {
      state.pending.delete(attemptId);
      queueStatusPublish(true);
      // A Stop or a newer Start invalidates this watcher. Its late network
      // response must not mutate the next run's counters or dedupe set.
      if (state.gen !== myGen || !state.running || state.paused) return;
      if (outcome.phase === 'confirmed') {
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
      if (outcome.phase === 'already' || visiblePhrase(alreadyPhrases)) {
        state.handledIds.add(target.id);
        markLiked(target.id, 'already');
        state.phase = 'already';
        state.statusText = I18N.t('status_already');
        state.lastEvent = I18N.t('event_already');
        return;
      }
      if (state.gen !== myGen || !state.running || state.paused) return;
      if (outcome.phase === 'blocked' || [401, 403, 429].indexOf(Number(outcome.status)) !== -1) {
        const reason = I18N.t('err_blocked', { status: outcome.status || '?' });
        autoPause(reason);
        state.lastError = reason;
        return;
      }
      const reason = I18N.t('err_unconfirmed');
      autoPause(reason);
      state.lastError = reason;
    }).catch(() => {
      state.pending.delete(attemptId);
      queueStatusPublish(true);
      if (state.gen === myGen && state.running && !state.paused) {
        state.lastError = I18N.t('err_unconfirmed');
        autoPause(state.lastError);
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.cmd) return;
    if (msg.cmd === 'network.likeResult') {
      state.lastLike = Object.assign({ ts: Date.now() }, msg);
      if (msg.phase === 'request_pending') {
        state.phase = 'request_pending';
        state.statusText = I18N.t('status_confirming');
        state.lastEvent = I18N.t('event_request_pending');
        clearWait();
      }
      finishAttempt(msg);
      return;
    }
    if (msg.cmd === 'debuggerLost') {
      autoPause(I18N.t('err_debugger_lost'));
      state.lastError = I18N.t('err_debugger_lost');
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
      while (state.pending.size >= MAX_PENDING_REQUESTS && engineAlive(myGen)) await sleep(120);
      if (!engineAlive(myGen)) return false;
      if (attemptNo > 0) {
        state.phase = 'retry_wait';
        state.statusText = I18N.t('status_retrying');
        state.lastEvent = I18N.t('event_retry');
        setWait(2000, 'retry');
        await sleep(2000);
        clearWait();
        if (!engineAlive(myGen)) return false;
        const fresh = findLikeTargets().find((item) => item.id === target.id);
        if (!fresh) {
          const reason = I18N.t('err_unconfirmed');
          autoPause(reason);
          state.lastError = reason;
          return false;
        }
        target = fresh;
      }

      const gate = await waitForInteractionGate(target, 15000, myGen);
      if (!engineAlive(myGen)) return false;
      if (!gate.ok) {
        const reason = gate.reason === 'match-banner' ? I18N.t('err_match_timeout') : I18N.t('err_interaction_blocked');
        autoPause(reason);
        state.lastError = reason;
        return false;
      }

      highlight(target.root, target.btn);
      const attemptId = 'a-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
      lastAlreadyToastTs = 0;
      state.attempt = { id: attemptId, cardId: target.id, number: attemptNo + 1 };
      const armed = armAttempt(attemptId, target.id);
      if (!(await armed.ready)) {
        cancelAttempt(attemptId);
        const reason = I18N.t('err_unconfirmed');
        autoPause(reason);
        state.lastError = reason;
        return false;
      }
      const rect = target.btn.getBoundingClientRect();
      const click = await new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage({
            cmd: 'trustedClick',
            x: Math.round(rect.left + rect.width / 2),
            y: Math.round(rect.top + rect.height / 2),
            expected: { cardId: target.id }
          }, (resp) => {
            if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
            else resolve(resp || { ok: false, error: I18N.t('err_noresp') });
          });
        } catch (e) { resolve({ ok: false, error: String(e) }); }
      });
      if (!engineAlive(myGen)) return false;
      if (!click || !click.ok) {
        cancelAttempt(attemptId);
        if (click && click.blocked && attemptNo === 0) continue;
        const reason = I18N.t('err_click', { err: (click && click.error) || '?' });
        autoPause(reason);
        state.lastError = reason;
        return false;
      }

      const requestState = await armed.request;
      if (requestState.phase === 'request_pending') {
        const pendingId = state.attempt.id;
        state.attempt = null;
        watchPendingAttempt(pendingId, target, armed.result, myGen);
        return true;
      }

      const outcome = await armed.result;
      state.attempt = null;
      if (!engineAlive(myGen)) return false;
      if (outcome.phase === 'confirmed') {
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
      if (outcome.phase === 'already' || lastAlreadyToastTs > Date.now() - 8500 || visiblePhrase(alreadyPhrases)) {
        state.handledIds.add(target.id);
        markLiked(target.id, 'already');
        state.phase = 'already';
        state.statusText = I18N.t('status_already');
        state.lastEvent = I18N.t('event_already');
        return true;
      }
      if (outcome.phase === 'blocked' || [401, 403, 429].indexOf(Number(outcome.status)) !== -1) {
        const reason = I18N.t('err_blocked', { status: outcome.status || '?' });
        autoPause(reason);
        state.lastError = reason;
        return false;
      }
      if ((outcome.phase === 'no_request' || outcome.phase === 'network_error' || outcome.phase === 'timeout' || Number(outcome.status) >= 500) && attemptNo === 0) continue;
      const reason = I18N.t('err_unconfirmed');
      autoPause(reason);
      state.lastError = reason;
      return false;
    }
    autoPause(I18N.t('err_unconfirmed'));
    return false;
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
    return state.counters.today + state.pending.size >= cap;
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
    for (let i = 0; i < 12 && engineAlive(myGen); i++) {
      if (findLikeTargets().length > 0) break;
      setWait(400, 'search');
      await sleep(400);
    }
    clearWait();
    console.log(LOG, 'pass started |', feedDiag());

    let stuck = 0;
    const STUCK_LIMIT = 60;
    while (engineAlive(myGen)) {
      if (captchaVisible()) { autoPause(I18N.t('err_captcha')); break; }
      if (capReached()) { state.phase = 'cap_reached'; state.statusText = I18N.t('status_cap'); state.running = false; clearWait(); break; }

      const targets = findLikeTargets();
      if (targets.length === 0) {
        const mounted = findLikeTargets(true);
        const nearest = nearestTarget(mounted);
        if (nearest && await revealTarget(nearest, myGen)) continue;
        const progressed = await advanceFeed(stuck >= 3);
        if (progressed) {
          stuck = 0;
          // "No pause" only removes the artificial wait between likes. Keep
          // scroll pacing independent so the virtual feed can render and load
          // the next batch before the next wheel event.
          const sMin = Math.max(0, Number(state.cfg.scrollPauseMin) || 0);
          const sMax = Math.max(sMin, Number(state.cfg.scrollPauseMax) || sMin);
          state.phase = 'scrolling';
          state.statusText = I18N.t('status_scroll');
          const scrollDelay = rand(sMin, sMax);
          setWait(scrollDelay, 'scroll');
          await sleep(scrollDelay);
          clearWait();
          continue;
        }
        // No progress: keep rescanning on a short interval — this also picks up
        // the user's manual scrolling and late lazy loads.
        stuck++;
        state.phase = 'searching';
        state.statusText = I18N.t('status_search_new');
        setWait(1000, 'search');
        await sleep(1000);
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
        state.lastError = I18N.t('err_unconfirmed');
        autoPause(state.lastError);
      }
      if (!engineAlive(myGen)) break;

      // Instant mode keeps the request/overlay safety checks but removes the
      // artificial wait. The three legacy presets still use their saved pace.
      let delay = 0;
      if (!state.cfg.instant) {
        const minD = Math.max(0, Number(state.cfg.minDelay) || 0);
        const maxD = Math.max(minD, Number(state.cfg.maxDelay) || minD);
        delay = rand(minD, maxD);
        if (state.cfg.longPauseEvery > 0 && state.counters.session > 0 &&
            state.counters.session % state.cfg.longPauseEvery === 0) {
          delay = rand(state.cfg.longPauseMinMs, state.cfg.longPauseMaxMs);
          state.phase = 'waiting_long';
          state.statusText = I18N.t('status_longpause');
          console.log(LOG, 'long pause', Math.round(delay / 1000), 's');
        } else {
          state.phase = 'waiting_pace';
          state.statusText = I18N.t('status_waiting');
          console.log(LOG, 'pause', Math.round(delay), 'ms (min=', minD, 'max=', maxD, ')');
        }
      } else {
        console.log(LOG, 'instant pace');
      }
      if (delay > 0) setWait(delay, state.phase === 'waiting_long' ? 'long' : 'pace');
      await sleep(delay);
      clearWait();
    }
  }

  function engineAlive(myGen) { return state.running && !state.paused && state.gen === myGen; }

  async function runEngine() {
    cancelSleeps();
    // Start/resume is a fresh pass. Do not let a request from an invalidated
    // generation keep its card hidden in the new scan.
    cancelAllAttempts();
    const myGen = ++state.gen;
    state.running = true;
    state.paused = false;
    state.phase = 'starting';
    state.lastError = null;
    state.lastEvent = null;
    state.dryRunSeen.clear();
    state.handledIds.clear();
    state.counters.session = 0;
    state.startedAt = Date.now();
    state.statusText = I18N.t('status_starting');
    updateBadge();
    console.log(LOG, 'engine started, gen=', myGen, '|', feedDiag());

    if (!(await applyFilters())) {
      const reason = (state.filterNote && state.filterNote.text) || I18N.t('note_filter_error');
      autoPause(reason);
      state.lastError = reason;
      detachDebugger();
      updateBadge();
      return;
    }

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
        setWait(1000, 'search');
        await sleep(1000);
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
      clearWait();
      detachDebugger();
      updateBadge();
      console.log(LOG, 'engine stopped. Session total:', state.counters.session);
    }
  }

  function loadCfg() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['cfg', 'counters', 'likedMapV3', 'likedMap', 'likedIds', 'storageSchemaVersion'], (data) => {
        state.cfg = Object.assign({}, DEFAULTS, data.cfg || {});
        if (data.counters) {
          state.counters.total = data.counters.total || 0;   // all-time, never reset
          if (data.counters.day === todayStr()) {
            state.counters.today = data.counters.today || 0;
            state.counters.day = data.counters.day;
          }
        }
        const now = Date.now();
        if (data.cfg && (data.cfg.pacingSchemaVersion !== 3 || !data.cfg.scrollPacingConfigured)) {
          // Preserve the user's old Calm/Normal/Turbo values. New installs
          // and old configs use the explicit instant toggle independently.
          state.cfg.instant = data.cfg.instant !== false;
          if (!data.cfg.scrollPacingConfigured && Number(data.cfg.scrollPauseMin) === 0 && Number(data.cfg.scrollPauseMax) === 0) {
            state.cfg.scrollPauseMin = DEFAULTS.scrollPauseMin;
            state.cfg.scrollPauseMax = DEFAULTS.scrollPauseMax;
          }
          state.cfg.pacingSchemaVersion = 3;
          state.cfg.scrollPacingConfigured = true;
          try { chrome.storage.local.set({ cfg: state.cfg }); } catch (e) {}
        }
        if (data.storageSchemaVersion === 3 && data.likedMapV3 && typeof data.likedMapV3 === 'object') {
          for (const id in data.likedMapV3) {
            const value = data.likedMapV3[id];
            const ts = value && typeof value === 'object' ? value.ts : value;
            if (ts && (now - ts) < LIKE_TTL_MS) state.liked.set(id, value && typeof value === 'object' ? value : { ts, outcome: 'confirmed' });
          }
        } else {
          // v2 persisted uncertain outcomes. They cannot be distinguished from
          // confirmed likes, so clear only the stale dedupe cache once. Counters
          // and settings remain untouched.
          try { chrome.storage.local.remove(['likedMap', 'likedIds']); } catch (e) {}
          try { chrome.storage.local.set({ storageSchemaVersion: 3, likedMapV3: {} }); } catch (e) {}
        }
        resolve();
      });
    });
  }
  function persistCounters() {
    chrome.storage.local.set({ counters: { today: state.counters.today, day: state.counters.day, total: state.counters.total } });
  }

  function statusPayload() {
    return {
      seq: statusSeq,
      updatedAt: Date.now(),
      phaseStartedAt,
      nextActionAt,
      lastEventAt,
      waitKind,
      running: state.running,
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
      chrome.runtime.sendMessage({ cmd: 'status.update', snapshot }, () => void chrome.runtime.lastError);
    } catch (e) {}
  }

  function cancelAllAttempts() {
    for (const [id, waiter] of attemptWaiters) {
      clearTimeout(waiter.timer);
      clearTimeout(waiter.noRequestTimer);
      waiter.resolveRequest({ phase: 'cancelled', status: 0 });
      waiter.resolve({ phase: 'cancelled', status: 0 });
      try { chrome.runtime.sendMessage({ cmd: 'attempt.cancel', attemptId: id }, () => void chrome.runtime.lastError); } catch (e) {}
    }
    attemptWaiters.clear();
    state.pending.clear();
    state.attempt = null;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.cmd) return;
    if (msg.cmd === 'start') {
      loadCfg().then(() => {
        if (msg.cfg) { state.cfg = Object.assign({}, DEFAULTS, msg.cfg); chrome.storage.local.set({ cfg: state.cfg }); }
        runEngine(); // always a fresh run; any older loop is invalidated via gen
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
      runEngine();
      sendResponse(statusPayload());
      return;
    }
    if (msg.cmd === 'getStatus') { sendResponse(statusPayload()); return; }
    if (msg.cmd === 'saveCfg') {
      state.cfg = Object.assign({}, DEFAULTS, msg.cfg || {});
      chrome.storage.local.set({ cfg: state.cfg });
      sendResponse({ ok: true });
      return;
    }
  });

  loadCfg().then(() => publishStatus());
  startToastObserver();
  console.log(LOG, 'content script loaded on', location.href);
})();

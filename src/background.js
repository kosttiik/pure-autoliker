/* Pure Auto-Liker — trusted input and network controller. */
(function () {
  'use strict';

  const LOG = '[PureLiker/bg]';
  const LIKE_URL = /\/users\/[^/]+\/reactions\/sent\/likes(?:[/?#]|$)/i;
  const REQUEST_TTL = 8000;
  const attached = new Set();
  const armed = new Map();
  const requests = new Map();
  const sessionStore = chrome.storage.session || null;
  let run = { tabId: null, phase: 'stopped', runId: 0, startedAt: null, lastError: null, lastStatus: null };
  const statusPorts = new Set();
  let persistTimer = null;

  function numberOrZero(value) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }

  // Keep the last content snapshot in the service worker. Popup instances are
  // short-lived, and the content script can disappear as soon as Stop detaches
  // the debugger; the completed totals must still be rendered afterwards.
  function rememberStatus(status) {
    if (!status || typeof status !== 'object') return;
    const previous = run.lastStatus || {};
    run.lastStatus = {
      running: status.running == null ? !!previous.running : !!status.running,
      paused: status.paused == null ? !!previous.paused : !!status.paused,
      session: numberOrZero(status.session),
      today: numberOrZero(status.today),
      total: numberOrZero(status.total),
      startedAt: status.startedAt || previous.startedAt || null,
      statusText: status.statusText || previous.statusText || 'stopped',
      currentMode: status.currentMode || null,
      filterNote: status.filterNote === undefined ? (previous.filterNote || null) : status.filterNote,
      lastError: status.lastError || null,
      lastHttpStatus: numberOrZero(status.lastHttpStatus),
      lastEvent: status.lastEvent === undefined ? (previous.lastEvent || null) : status.lastEvent,
      onFeed: status.onFeed == null ? !!previous.onFeed : !!status.onFeed,
      attempt: status.attempt || null,
      pending: numberOrZero(status.pending),
      phase: status.phase || previous.phase || 'stopped',
      seq: numberOrZero(status.seq),
      updatedAt: status.updatedAt || previous.updatedAt || null,
      phaseStartedAt: status.phaseStartedAt || previous.phaseStartedAt || null,
      nextActionAt: status.nextActionAt || null,
      lastEventAt: status.lastEventAt === undefined ? (previous.lastEventAt || null) : status.lastEventAt,
      waitKind: status.waitKind || null
    };
  }

  function stoppedStatus() {
    const saved = run.lastStatus || {};
    return Object.assign({
      ok: true,
      runTabId: null,
      running: false,
      paused: run.phase === 'paused',
      phase: run.phase || 'stopped',
      statusText: 'stopped',
      session: 0,
      today: 0,
      total: 0,
      lastEvent: null,
      lastHttpStatus: 0,
      lastError: run.lastError || null
    }, saved, {
      ok: true,
      runTabId: null,
      running: false,
      paused: run.phase === 'paused',
      phase: run.phase || 'stopped',
      statusText: saved.statusText || 'stopped',
      lastError: run.lastError || saved.lastError || null
    });
  }

  function persistRun() {
    if (!sessionStore) return;
    try { sessionStore.set({ pureRun: run }); } catch (e) {}
  }

  function persistRunSoon() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistRun();
    }, 250);
  }

  function statusForPopup() {
    if (run.tabId == null) return Object.assign({ runId: run.runId }, stoppedStatus());
    return Object.assign({ ok: true, runTabId: run.tabId, runId: run.runId }, run.lastStatus || {
      running: run.phase === 'running',
      paused: run.phase === 'paused',
      phase: run.phase === 'paused' ? 'paused' : run.phase === 'running' ? 'starting' : 'stopped',
      statusText: run.phase === 'paused' ? 'paused' : run.phase === 'running' ? 'starting…' : 'stopped'
    }, { ok: true, runTabId: run.tabId, runId: run.runId });
  }

  function broadcastStatus(status) {
    const payload = { type: 'status.snapshot', snapshot: Object.assign({ ok: true, runTabId: run.tabId, runId: run.runId }, status || {}) };
    for (const port of statusPorts) {
      try { port.postMessage(payload); }
      catch (e) { statusPorts.delete(port); }
    }
  }

  function handleStatusUpdate(snapshot, senderTabId) {
    if (senderTabId == null || run.tabId !== senderTabId || !snapshot) return;
    rememberStatus(snapshot);
    if (snapshot.paused) {
      run.phase = 'paused';
      run.lastError = snapshot.lastError || null;
    } else if (snapshot.running) {
      run.phase = 'running';
      run.lastError = null;
    } else if (snapshot.phase === 'stopped' || snapshot.phase === 'cap_reached') {
      run.phase = 'stopped';
      run.lastError = snapshot.lastError || null;
    }
    persistRunSoon();
    broadcastStatus(Object.assign({ ok: true, runTabId: run.tabId, runId: run.runId }, run.lastStatus));
  }

  if (sessionStore) {
    try {
      sessionStore.get(['pureRun'], (data) => {
        if (data && data.pureRun && typeof data.pureRun === 'object') {
          run = Object.assign(run, data.pureRun);
          if (run.phase === 'running' || run.phase === 'waiting') run.phase = 'recovering';
        }
      });
    } catch (e) {}
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (!port || port.name !== 'pure-status') return;
    statusPorts.add(port);
    try { port.postMessage({ type: 'status.snapshot', snapshot: statusForPopup() }); } catch (e) {}
    port.onDisconnect.addListener(() => statusPorts.delete(port));
  });

  function sendTab(tabId, message) {
    return new Promise((resolve) => {
      if (tabId == null) { resolve(null); return; }
      try {
        chrome.tabs.sendMessage(tabId, message, (response) => {
          void chrome.runtime.lastError;
          resolve(response || null);
        });
      } catch (e) { resolve(null); }
    });
  }

  function sendLikeEvent(tabId, payload) {
    sendTab(tabId, Object.assign({ cmd: 'network.likeResult' }, payload));
  }

  function requestMap(tabId) {
    let map = requests.get(tabId);
    if (!map) { map = new Map(); requests.set(tabId, map); }
    return map;
  }

  function pruneRequests(tabId) {
    const map = requests.get(tabId);
    if (!map) return;
    const now = Date.now();
    for (const [requestId, item] of map) if (now - item.startedAt > REQUEST_TTL) map.delete(requestId);
    if (!map.size) requests.delete(tabId);
  }

  function cmd(tabId, method, params) {
    return new Promise((resolve, reject) => {
      chrome.debugger.sendCommand({ tabId }, method, params || {}, (result) => {
        if (chrome.runtime.lastError) { reject(chrome.runtime.lastError); return; }
        resolve(result);
      });
    });
  }

  function guardExpression(x, y, expected) {
    const args = JSON.stringify({ x, y, cardId: String(expected.cardId || '') });
    return `(() => {
      const a = ${args};
      const hit = document.elementFromPoint(a.x, a.y);
      const btn = hit && hit.closest ? hit.closest('button') : null;
      if (!btn) return { ok: false, reason: 'no-button' };
      const paths = Array.from(btn.querySelectorAll('svg path')).map(p => String(p.getAttribute('d') || '').trim());
      const unliked = paths.some(d => d.indexOf('M16.0004 30.7899') === 0);
      const liked = paths.some(d => d.indexOf('M31.089 3.51995') === 0);
      let card = btn;
      let cardId = '';
      while (card && card !== document.body) {
        const marker = card.querySelector && card.querySelector('[id^="announcement-animation-"]');
        if (marker) { cardId = marker.id.replace(/^announcement-animation-/, '').replace(/-+$/, ''); break; }
        card = card.parentElement;
      }
      const r = btn.getBoundingClientRect();
      return { ok: !!(unliked && !liked && cardId === a.cardId && r.width > 0 && r.height > 0), reason: unliked ? (cardId === a.cardId ? 'visible' : 'wrong-card') : 'not-unliked', cardId, tag: hit.tagName || '' };
    })()`;
  }

  async function attach(tabId) {
    if (attached.has(tabId)) return;
    await new Promise((resolve, reject) => {
      chrome.debugger.attach({ tabId }, '1.3', () => {
        if (chrome.runtime.lastError) { reject(chrome.runtime.lastError); return; }
        attached.add(tabId);
        resolve();
      });
    });
    try { await cmd(tabId, 'Network.enable', {}); }
    catch (e) {
      attached.delete(tabId);
      try { await new Promise((resolve) => chrome.debugger.detach({ tabId }, resolve)); } catch (ignored) {}
      throw e;
    }
    console.log(LOG, 'debugger attached + Network enabled', tabId);
  }

  async function detach(tabId) {
    armed.delete(tabId);
    requests.delete(tabId);
    if (!attached.has(tabId)) return;
    await new Promise((resolve) => {
      chrome.debugger.detach({ tabId }, () => { attached.delete(tabId); resolve(); });
    });
  }

  async function guardedClick(tabId, x, y, expected) {
    await attach(tabId);
    if (!expected || !expected.cardId) {
      await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' });
      await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
      await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
      return { ok: true };
    }
    const evaluateGuard = () => cmd(tabId, 'Runtime.evaluate', { expression: guardExpression(x, y, expected), returnByValue: true, awaitPromise: false });
    let guard = await evaluateGuard();
    if (!guard || !guard.result || !guard.result.value || !guard.result.value.ok) return { ok: false, blocked: true, error: (guard && guard.result && guard.result.value && guard.result.value.reason) || 'coordinate-guard' };
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' });
    guard = await evaluateGuard();
    if (!guard || !guard.result || !guard.result.value || !guard.result.value.ok) return { ok: false, blocked: true, error: (guard && guard.result && guard.result.value && guard.result.value.reason) || 'coordinate-guard' };
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
    return { ok: true };
  }

  async function trustedWheel(tabId, x, y, deltaY, expected) {
    await attach(tabId);
    if (expected && expected.feed) {
      const guard = await cmd(tabId, 'Runtime.evaluate', {
        expression: `(() => { const list = document.querySelector('#recommendations-list'); const hit = document.elementFromPoint(${Number(x)}, ${Number(y)}); return !!(list && hit && (hit === list || list.contains(hit))); })()`,
        returnByValue: true
      });
      if (!guard || !guard.result || !guard.result.value) return { ok: false, blocked: true, error: 'scroller-covered' };
    }
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, pointerType: 'mouse' });
    return { ok: true };
  }

  async function trustedType(tabId, text) {
    await attach(tabId);
    await cmd(tabId, 'Input.insertText', { text: String(text || '') });
    return { ok: true };
  }

  const KEYS = { Escape: { key: 'Escape', code: 'Escape', vk: 27 } };
  async function trustedKey(tabId, name) {
    const k = KEYS[name];
    if (!k) throw new Error('unknown key: ' + name);
    await attach(tabId);
    await cmd(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk });
    await cmd(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk });
    return { ok: true };
  }

  async function findRunTab(preferredTabId) {
    const tabs = await new Promise((resolve) => chrome.tabs.query({}, resolve));
    const eligible = (tabs || []).filter((tab) => /^https:\/\/pure\.app\/app\//.test(tab.url || ''));
    const preferred = eligible.find((tab) => tab.id === preferredTabId);
    return preferred || eligible.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
  }

  async function startRun(cfg, preferredTabId) {
    const tab = await findRunTab(preferredTabId);
    if (!tab) {
      broadcastStatus({ ok: false, runTabId: null, running: false, paused: false, phase: 'stopped', statusText: 'open_feed', error: 'open_feed', onFeed: false });
      return { ok: false, error: 'open_feed' };
    }
    if (run.tabId != null && run.tabId !== tab.id) {
      const oldStatus = await sendTab(run.tabId, { cmd: 'stop' });
      rememberStatus(oldStatus);
      await detach(run.tabId);
    }
    run = { tabId: tab.id, phase: 'running', runId: run.runId + 1, startedAt: Date.now(), lastError: null, lastStatus: run.lastStatus || null };
    persistRun();
    const status = await sendTab(tab.id, { cmd: 'start', cfg });
    if (!status) {
      run.phase = 'paused';
      run.lastError = 'content_unavailable';
      persistRun();
      broadcastStatus({ ok: false, runTabId: tab.id, running: false, paused: true, phase: 'paused', statusText: 'content unavailable', lastError: 'content_unavailable' });
      return { ok: false, error: 'content_unavailable' };
    }
    rememberStatus(status);
    persistRun();
    broadcastStatus(Object.assign({ ok: true, runTabId: tab.id, runId: run.runId }, run.lastStatus));
    return Object.assign({ ok: true, runTabId: tab.id, runId: run.runId }, status);
  }

  async function stopRun() {
    const tabId = run.tabId;
    const finalStatus = tabId != null ? await sendTab(tabId, { cmd: 'stop' }) : null;
    rememberStatus(finalStatus);
    // Mark the detach as intentional so onDetach does not send a spurious
    // debuggerLost message back into the content script after Stop.
    if (tabId != null) {
      run.phase = 'stopping';
      await detach(tabId);
    }
    run = { tabId: null, phase: 'stopped', runId: run.runId + 1, startedAt: null, lastError: null, lastStatus: run.lastStatus || null };
    persistRun();
    const stopped = Object.assign(stoppedStatus(), finalStatus || {}, {
      ok: true,
      runTabId: null,
      running: false,
      paused: false,
      phase: 'stopped',
      runId: run.runId,
      statusText: (finalStatus && finalStatus.statusText) || (run.lastStatus && run.lastStatus.statusText) || 'stopped'
    });
    rememberStatus(stopped);
    broadcastStatus(stopped);
    return stopped;
  }

  chrome.debugger.onEvent.addListener((source, method, params) => {
    const tabId = source && source.tabId;
    if (tabId == null) return;
    const map = requestMap(tabId);
    if (method === 'Network.requestWillBeSent') {
      const req = params && params.request;
      const url = String((req && req.url) || '');
      if (!req || String(req.method || '').toUpperCase() !== 'POST' || !LIKE_URL.test(url)) return;
      const attempt = armed.get(tabId);
      if (!attempt || Date.now() - attempt.armedAt > REQUEST_TTL) return;
      armed.delete(tabId);
      map.set(params.requestId, Object.assign({}, attempt, { requestId: params.requestId, startedAt: Date.now(), url }));
      sendLikeEvent(tabId, { attemptId: attempt.attemptId, phase: 'request_pending', status: 0, url });
      return;
    }
    if (method === 'Network.responseReceived') {
      const item = map.get(params.requestId);
      if (!item) return;
      const status = Number(params.response && params.response.status) || 0;
      map.delete(params.requestId);
      const blocked = status === 401 || status === 403 || status === 429;
      sendLikeEvent(tabId, { attemptId: item.attemptId, phase: status >= 200 && status < 300 ? 'confirmed' : blocked ? 'blocked' : 'rejected', status, url: item.url, blocked });
      pruneRequests(tabId);
      return;
    }
    if (method === 'Network.loadingFailed') {
      const item = map.get(params.requestId);
      if (!item) return;
      map.delete(params.requestId);
      sendLikeEvent(tabId, { attemptId: item.attemptId, phase: 'network_error', status: 0, errorText: params.errorText || '' });
      pruneRequests(tabId);
    }
  });

  chrome.debugger.onDetach.addListener((source) => {
    const tabId = source && source.tabId;
    if (tabId == null) return;
    attached.delete(tabId);
    armed.delete(tabId);
    requests.delete(tabId);
    if (run.tabId === tabId && run.phase === 'running') {
      run.phase = 'paused';
      run.lastError = 'debugger_lost';
      persistRun();
      sendTab(tabId, { cmd: 'debuggerLost' });
    }
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    attached.delete(tabId);
    armed.delete(tabId);
    requests.delete(tabId);
    if (run.tabId === tabId) {
      run = { tabId: null, phase: 'stopped', runId: run.runId + 1, startedAt: null, lastError: 'tab_closed', lastStatus: run.lastStatus || null };
      persistRun();
      broadcastStatus(Object.assign(stoppedStatus(), { lastError: 'tab_closed', statusText: 'tab closed' }));
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.cmd) return;
    const senderTabId = sender.tab && sender.tab.id;
    const tabId = senderTabId != null ? senderTabId : run.tabId;
    if (msg.cmd === 'status.update') {
      handleStatusUpdate(msg.snapshot, senderTabId);
      sendResponse({ ok: true });
      return;
    }
    if (msg.cmd === 'run.start') { startRun(msg.cfg || {}, msg.preferredTabId).then(sendResponse); return true; }
    if (msg.cmd === 'run.stop') { stopRun().then(sendResponse); return true; }
    if (msg.cmd === 'run.resume') {
      if (run.tabId == null) { sendResponse({ ok: false, error: 'no_run' }); return; }
      sendTab(run.tabId, { cmd: 'resume' }).then((response) => sendResponse(Object.assign({ ok: true }, response || {})));
      return true;
    }
    if (msg.cmd === 'run.status') {
      if (run.tabId == null) { sendResponse(stoppedStatus()); return true; }
      sendTab(run.tabId, { cmd: 'getStatus' }).then((status) => {
        if (status) { rememberStatus(status); persistRunSoon(); }
      sendResponse(Object.assign({ ok: true, runTabId: run.tabId, runId: run.runId, phase: run.phase, lastError: run.lastError }, status || run.lastStatus || { running: false, paused: run.phase === 'paused' }));
      });
      return true;
    }
    if (msg.cmd === 'config.save') {
      chrome.storage.local.set({ cfg: msg.cfg || {} });
      sendTab(run.tabId, { cmd: 'saveCfg', cfg: msg.cfg || {} }).then(() => sendResponse({ ok: true }));
      return true;
    }
    if (msg.cmd === 'attempt.arm') {
      if (tabId == null) { sendResponse({ ok: false, error: 'no_tab' }); return; }
      armed.set(tabId, { attemptId: String(msg.attemptId || ''), cardId: String(msg.cardId || ''), armedAt: Date.now() });
      sendResponse({ ok: true });
      return;
    }
    if (msg.cmd === 'attempt.cancel') { if (tabId != null) armed.delete(tabId); sendResponse({ ok: true }); return; }
    if (msg.cmd === 'trustedClick') {
      if (tabId == null) { sendResponse({ ok: false, error: 'no_tab' }); return; }
      guardedClick(tabId, Number(msg.x), Number(msg.y), msg.expected || {}).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
      return true;
    }
    if (msg.cmd === 'trustedWheel' || msg.cmd === 'trustedType' || msg.cmd === 'trustedKey') {
      if (tabId == null) { sendResponse({ ok: false, error: 'no_tab' }); return; }
      const task = msg.cmd === 'trustedWheel' ? trustedWheel(tabId, Number(msg.x), Number(msg.y), Number(msg.deltaY), msg.expected) : msg.cmd === 'trustedType' ? trustedType(tabId, msg.text) : trustedKey(tabId, msg.key);
      task.then(sendResponse, (e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
      return true;
    }
    if (msg.cmd === 'badge') {
      if (senderTabId != null) {
        chrome.action.setBadgeBackgroundColor({ color: msg.color || '#E6219A' });
        chrome.action.setBadgeText({ tabId: senderTabId, text: msg.text || '' });
      }
      sendResponse({ ok: true });
      return;
    }
    if (msg.cmd === 'detachDebugger') { detach(tabId).then(() => sendResponse({ ok: true })); return true; }
  });
})();

/* Pure Auto-Liker — trusted input and network controller. */
(function () {
  'use strict';
  importScripts('config.js', 'selectors.js');
  const PURE = globalThis.__PURE;
  const connecting = new Map();
  const inputs = new Map();
  const disconnecting = new Map();
  const pressed = new Map();
  let controlVersion = 0;
  let startTask = null;
  let stopTask = null;
  let attachMs = 0;

  const LOG = '[PureLiker/bg]';
  const LIKE_URL = /\/users\/[^/]+\/reactions\/sent\/likes(?:[/?#]|$)/i;
  const UNBLOCK_URL = /\/users\/([^/]+)\/reactions\/sent\/blocking(?:[/?#]|$)/i;
  const REQUEST_TTL = 300000;
  const recovering = new Map();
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
      runMode: status.runMode || previous.runMode || 'likes',
      clearCount: numberOrZero(status.clearCount),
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
      reservedIds: status.reservedIds || [],
      phase: status.phase || previous.phase || 'stopped',
      seq: numberOrZero(status.seq),
      updatedAt: status.updatedAt || previous.updatedAt || null,
      phaseStartedAt: status.phaseStartedAt || previous.phaseStartedAt || null,
      nextActionAt: status.nextActionAt || null,
      lastEventAt: status.lastEventAt === undefined ? (previous.lastEventAt || null) : status.lastEventAt,
      waitKind: status.waitKind || null,
      diagnostics: status.diagnostics || previous.diagnostics || null,
      queue: Array.isArray(status.queue) ? status.queue : previous.queue || [],
      clearQueue: Array.isArray(status.clearQueue) ? status.clearQueue : previous.clearQueue || []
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
    if (run.phase === 'stopping' || snapshot.runToken !== run.runId) return;
    if (snapshot.seq < run.lastStatus?.seq) return;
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

  const restored = new Promise(resolve => {
    if (!sessionStore) return resolve();
    try {
      sessionStore.get(['pureRun'], (data) => {
        if (data && data.pureRun && typeof data.pureRun === 'object') {
          if (controlVersion) return resolve();
          run = Object.assign(run, data.pureRun);
          if (run.phase === 'running' || run.phase === 'waiting') {
            run.phase = 'running';
            recoverConnection(run.tabId);
          }
          broadcastStatus(statusForPopup());
        }
        resolve();
      });
    } catch (e) { resolve(); }
  });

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
    sendTab(tabId, Object.assign({ cmd: 'network.likeResult', runToken: run.runId }, payload));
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

  function guardExpression(expected) {
    return '(' + PURE.clickPoint.toString() + ')(' + JSON.stringify(expected) + ',' + JSON.stringify(PURE.SEL) + ')';
  }

  function attach(tabId) {
    if (disconnecting.has(tabId)) return disconnecting.get(tabId).then(() => attach(tabId));
    if (connecting.has(tabId)) return connecting.get(tabId);
    if (attached.has(tabId)) return Promise.resolve();
    const task = (async () => {
      const started = performance.now();
      await new Promise((resolve, reject) => chrome.debugger.attach({ tabId }, '1.3', () => {
        const error = chrome.runtime.lastError;
        if (error && !/already attached/i.test(error.message)) reject(new Error(error.message));
        else { attached.add(tabId); resolve(); }
      }));
      try { await cmd(tabId, 'Network.enable'); }
      catch (error) {
        await new Promise(resolve => chrome.debugger.detach({ tabId }, resolve));
        attached.delete(tabId);
        throw error;
      }
      attachMs = Math.round(performance.now() - started);
    })();
    connecting.set(tabId, task);
    task.then(() => connecting.delete(tabId), () => connecting.delete(tabId));
    return task;
  }

  async function releaseMouse(tabId) {
    const point = pressed.get(tabId);
    if (!point) return;
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
    pressed.delete(tabId);
  }

  function detach(tabId) {
    if (disconnecting.has(tabId)) return disconnecting.get(tabId);
    const task = finishDetach(tabId);
    disconnecting.set(tabId, task);
    task.then(() => disconnecting.delete(tabId), () => disconnecting.delete(tabId));
    return task;
  }

  async function finishDetach(tabId) {
    armed.delete(tabId);
    requests.delete(tabId);
    await (connecting.get(tabId) || Promise.resolve()).catch(() => {});
    await (inputs.get(tabId) || Promise.resolve()).catch(() => {});
    if (!attached.has(tabId)) return;
    try { await releaseMouse(tabId); }
    finally {
      await new Promise(resolve => chrome.debugger.detach({ tabId }, resolve));
      attached.delete(tabId);
      pressed.delete(tabId);
    }
  }

  function inputAllowed(tabId, token) {
    return run.tabId === tabId && run.runId === token && run.phase === 'running';
  }

  function queueInput(tabId, token, action) {
    const task = (inputs.get(tabId) || Promise.resolve()).catch(() => {}).then(async () => {
      if (!inputAllowed(tabId, token)) return { ok: false, error: 'cancelled' };
      const alive = () => inputAllowed(tabId, token);
      if (recovering.has(tabId)) await recovering.get(tabId).task;
      if (!alive()) return { ok: false, error: 'cancelled' };
      try { return await action(alive); }
      catch (error) {
        if (alive()) recoverConnection(tabId);
        return { ok: false, recoverable: true, error: String(error.message || error) };
      }
    });
    inputs.set(tabId, task);
    task.then(() => { if (inputs.get(tabId) === task) inputs.delete(tabId); }, () => { if (inputs.get(tabId) === task) inputs.delete(tabId); });
    return task;
  }

  function recoverConnection(tabId) {
    if (recovering.has(tabId)) return recovering.get(tabId).task;
    const token = run.runId, version = controlVersion;
    const alive = () => inputAllowed(tabId, token) && version === controlVersion;
    const entry = { task: null, wake: null, timer: null };
    entry.task = (async () => {
      await sendTab(tabId, { cmd: 'debuggerLost', runToken: token });
      let failures = 0;
      while (alive()) {
        try {
          if (attached.has(tabId)) await cmd(tabId, 'Network.enable');
          else await attach(tabId);
          if (!alive()) return;
          await releaseMouse(tabId);
          await sendTab(tabId, { cmd: 'debuggerRestored', runToken: token, attachMs });
          return;
        } catch (error) {
          attached.delete(tabId);
          if (!alive()) return;
          await sendTab(tabId, { cmd: 'debuggerLost', runToken: token, error: String(error.message || error) });
          await new Promise(resolve => {
            entry.wake = resolve;
            entry.timer = setTimeout(resolve, Math.min(5000, 250 * 2 ** Math.min(failures++, 5)));
          });
          entry.wake = null;
        }
      }
    })();
    recovering.set(tabId, entry);
    entry.task.finally(() => { if (recovering.get(tabId) === entry) recovering.delete(tabId); });
    return entry.task;
  }

  function cancelRecovery(tabId) {
    const entry = recovering.get(tabId);
    if (!entry) return;
    clearTimeout(entry.timer);
    if (entry.wake) entry.wake();
  }

  async function guardedHover(tabId, expected, alive) {
    await attach(tabId);
    if (!alive()) return { ok: false, error: 'cancelled' };
    const result = await cmd(tabId, 'Runtime.evaluate', { expression: guardExpression(expected), returnByValue: true });
    const point = result?.result?.value;
    if (!point?.ok || !alive()) return { ok: false, error: point?.reason || 'cancelled' };
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0, pointerType: 'mouse' });
    return { ok: true };
  }

  async function guardedClick(tabId, expected, alive) {
    await attach(tabId);
    if (!alive()) return { ok: false, error: 'cancelled' };
    const evaluate = async () => {
      const result = await cmd(tabId, 'Runtime.evaluate', { expression: guardExpression(expected), returnByValue: true });
      return result && result.result && result.result.value || { ok: false, reason: 'target-unavailable' };
    };
    let point = await evaluate();
    if (!point.ok) return { ok: false, blocked: true, error: point.reason };
    if (!alive()) return { ok: false, error: 'cancelled' };
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0, pointerType: 'mouse' });
    point = await evaluate();
    if (!point.ok) return { ok: false, blocked: true, error: point.reason };
    if (!alive()) return { ok: false, error: 'cancelled' };
    pressed.set(tabId, { x: point.x, y: point.y });
    const startedAt = performance.now();
    try {
      await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
    } finally {
      // A failed press can still have reached the page. Always send the release.
      try { await releaseMouse(tabId); }
      catch (error) { await releaseMouse(tabId); }
    }
    return { ok: true, ageMs: performance.now() - startedAt };
  }

  async function trustedWheel(tabId, x, y, deltaY, expected, alive) {
    await attach(tabId);
    if (expected && expected.feed) {
      const guard = await cmd(tabId, 'Runtime.evaluate', {
        expression: `(() => { const list = document.querySelector('#recommendations-list'); const hit = document.elementFromPoint(${Number(x)}, ${Number(y)}); return !!(list && hit && (hit === list || list.contains(hit))); })()`,
        returnByValue: true
      });
      if (!guard || !guard.result || !guard.result.value) return { ok: false, blocked: true, error: 'scroller-covered' };
    }
    if (!alive()) return { ok: false, error: 'cancelled' };
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, pointerType: 'mouse' });
    return { ok: true };
  }

  async function trustedType(tabId, text, alive) {
    await attach(tabId);
    if (!alive()) return { ok: false, error: 'cancelled' };
    await cmd(tabId, 'Input.insertText', { text: String(text || '') });
    return { ok: true };
  }

  const KEYS = { Escape: { key: 'Escape', code: 'Escape', vk: 27 } };
  async function trustedKey(tabId, name, alive) {
    const k = KEYS[name];
    if (!k) throw new Error('unknown key: ' + name);
    await attach(tabId);
    if (!alive()) return { ok: false, error: 'cancelled' };
    try { await cmd(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk }); }
    finally { await cmd(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk }); }
    return { ok: true };
  }

  async function findRunTab(preferredTabId) {
    const tabs = await new Promise((resolve) => chrome.tabs.query({}, resolve));
    const eligible = (tabs || []).filter((tab) => /^https:\/\/pure\.app\/app\//.test(tab.url || ''));
    const preferred = eligible.find((tab) => tab.id === preferredTabId);
    return preferred || eligible.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
  }

  function startRun(cfg, preferredTabId, resume = false, clearCategories = null) {
    if (startTask) return startTask;
    if (!resume && ['running', 'paused'].includes(run.phase)) return Promise.resolve({ ...statusForPopup(), ok: false, error: 'run_busy' });
    const version = ++controlVersion;
    const task = (async () => {
      if (stopTask) await stopTask;
      const tab = await findRunTab(preferredTabId);
      if (version !== controlVersion) return { ok: false, error: 'cancelled' };
      if (!tab) return { ok: false, error: 'open_feed' };
      if (run.tabId != null && run.tabId !== tab.id) {
        const old = run.tabId;
        run.phase = 'stopping';
        await sendTab(old, { cmd: 'stop' });
        await detach(old);
      }
      if (version !== controlVersion) return { ok: false, error: 'cancelled' };
      run = { ...run, tabId: tab.id, cfg: PURE.normalizeConfig(cfg), phase: 'starting', runId: run.runId + 1, startedAt: resume ? run.startedAt : Date.now(), lastError: null };
      const token = run.runId;
      broadcastStatus({ running: true, paused: false, phase: 'starting', statusText: 'connecting', lastError: null });
      const ready = await sendTab(tab.id, { cmd: 'getStatus' });
      if (version !== controlVersion) return { ok: false, error: 'cancelled' };
      if (!ready || !ready.onFeed || (!clearCategories && ready.onBlocklist)) throw new Error(!ready ? 'content_unavailable' : clearCategories ? 'open_blocklist' : 'open_feed');
      await attach(tab.id);
      if (version !== controlVersion) return { ok: false, error: 'cancelled' };
      run.phase = 'running';
      const status = await sendTab(tab.id, { cmd: clearCategories ? 'clear.start' : resume && ready.paused ? 'resume' : 'start', categories: clearCategories, cfg: PURE.normalizeConfig(cfg), runToken: token, attachMs });
      if (version !== controlVersion) return { ok: false, error: 'cancelled' };
      if (!status) throw new Error('content_unavailable');
      rememberStatus(status);
      persistRun();
      broadcastStatus(statusForPopup());
      return statusForPopup();
    })().catch(async error => {
      if (version !== controlVersion) return { ok: false, error: 'cancelled' };
      run.phase = clearCategories ? 'stopped' : 'paused';
      run.lastError = String(error.message || error);
      await detach(run.tabId);
      run.lastStatus = { ...(run.lastStatus || {}), runMode: clearCategories ? 'clear' : 'likes', running: false, paused: !clearCategories, phase: clearCategories ? 'stopped' : 'paused', statusText: clearCategories ? run.lastError : 'paused', lastError: run.lastError };
      persistRun();
      broadcastStatus(statusForPopup());
      return { ...statusForPopup(), ok: false, error: run.lastError };
    });
    startTask = task;
    task.finally(() => { if (startTask === task) startTask = null; });
    return task;
  }

  function stopRun() {
    if (stopTask) return stopTask;
    ++controlVersion;
    cancelRecovery(run.tabId);
    run.phase = 'stopping';
    const task = finishStop();
    stopTask = task;
    task.then(() => { if (stopTask === task) stopTask = null; }, () => { if (stopTask === task) stopTask = null; });
    return task;
  }

  async function finishStop() {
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
    if (tabId == null || run.tabId !== tabId || run.phase !== 'running') return;
    pruneRequests(tabId);
    const map = requestMap(tabId);
    if (method === 'Network.requestWillBeSent') {
      const req = params && params.request;
      const url = String((req && req.url) || '');
      const attempt = armed.get(tabId);
      const methodName = String(req?.method || '').toUpperCase();
      const unblock = UNBLOCK_URL.exec(url);
      if (!req || !attempt || (attempt.kind === 'unblock' ? methodName !== 'DELETE' || !unblock || unblock[1] !== attempt.cardId : methodName !== 'POST' || !LIKE_URL.test(url))) return;
      if (!attempt || Date.now() - attempt.armedAt > 10000) return;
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
      sendLikeEvent(tabId, { runToken: item.runToken, attemptId: item.attemptId, phase: status >= 200 && status < 300 ? 'confirmed' : blocked ? 'blocked' : 'rejected', status, url: item.url, blocked });
      pruneRequests(tabId);
      return;
    }
    if (method === 'Network.loadingFailed') {
      const item = map.get(params.requestId);
      if (!item) return;
      map.delete(params.requestId);
      sendLikeEvent(tabId, { runToken: item.runToken, attemptId: item.attemptId, phase: 'network_error', status: 0, errorText: params.errorText || '' });
      pruneRequests(tabId);
    }
  });

  chrome.debugger.onDetach.addListener((source) => {
    const tabId = source && source.tabId;
    if (tabId == null) return;
    attached.delete(tabId);
    armed.delete(tabId);
    // Keep in-flight correlations: a late response may arrive after reconnect.
    if (run.tabId === tabId && run.phase === 'running' && !disconnecting.has(tabId)) recoverConnection(tabId);
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    attached.delete(tabId);
    armed.delete(tabId);
    requests.delete(tabId);
    if (run.tabId === tabId) {
      cancelRecovery(tabId);
      run = { tabId: null, phase: 'stopped', runId: run.runId + 1, startedAt: null, lastError: 'tab_closed', lastStatus: run.lastStatus || null };
      persistRun();
      broadcastStatus(Object.assign(stoppedStatus(), { lastError: 'tab_closed', statusText: 'tab closed' }));
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.cmd) return;
    const senderTabId = sender.tab && sender.tab.id;
    const tabId = senderTabId != null ? senderTabId : run.tabId;
    if (msg.cmd === 'feed.reloaded') {
      restored.then(async () => {
        const token = run.runId;
        if (!inputAllowed(senderTabId, token) || run.lastStatus?.runMode !== 'likes') return;
        const fresh = await sendTab(senderTabId, { cmd: 'getStatus' });
        if (!inputAllowed(senderTabId, token) || fresh?.runToken !== 0 || !fresh.onFeed || fresh.onBlocklist) return;
        // A new document starts its own sequence. Retire replies from the old one.
        const next = ++run.runId;
        const restore = {
          session: run.lastStatus.session, startedAt: run.startedAt,
          reservedIds: run.lastStatus.reservedIds,
          completedIds: (run.lastStatus.queue || []).filter(item => item.terminal).map(item => item.id)
        };
        run.lastStatus = { ...run.lastStatus, seq: 0, queue: [], phase: 'starting', statusText: 'connecting' };
        armed.delete(senderTabId);
        const previousRecovery = recovering.get(senderTabId);
        cancelRecovery(senderTabId);
        persistRun();
        broadcastStatus(statusForPopup());
        if (previousRecovery) await previousRecovery.task;
        if (!inputAllowed(senderTabId, next)) return;
        await recoverConnection(senderTabId);
        if (!inputAllowed(senderTabId, next)) return;
        const status = await sendTab(senderTabId, { cmd: 'start', runToken: next, cfg: run.cfg, restore, attachMs });
        if (!inputAllowed(senderTabId, next)) return;
        if (status?.runToken === next) handleStatusUpdate(status, senderTabId);
        else {
          run.phase = 'paused';
          run.lastError = 'content_unavailable';
          run.lastStatus = { ...run.lastStatus, running: false, paused: true, phase: 'paused', lastError: run.lastError };
          persistRun();
          broadcastStatus(statusForPopup());
        }
      }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
      return true;
    }
    if (msg.cmd === 'status.update') {
      handleStatusUpdate(msg.snapshot, senderTabId);
      sendResponse({ ok: true });
      return;
    }
    if (msg.cmd === 'clear.start') {
      const categories = Array.isArray(msg.categories) ? [...new Set(msg.categories)].filter(value => ['casual', 'serious', 'virtual', 'everything'].includes(value)) : [];
      if (!categories.length) { sendResponse({ ok: false, error: 'clear_choose' }); return; }
      startRun(msg.cfg || {}, msg.preferredTabId, false, categories).then(sendResponse); return true;
    }
    if (msg.cmd === 'run.start') { startRun(msg.cfg || {}, msg.preferredTabId).then(sendResponse); return true; }
    if (msg.cmd === 'run.stop') { stopRun().then(sendResponse, error => sendResponse({ ok: false, error: String(error) })); return true; }
    if (msg.cmd === 'run.resume') {
      if (run.tabId == null) { sendResponse({ ok: false, error: 'no_run' }); return; }
      startRun(msg.cfg || {}, run.tabId, true).then(sendResponse);
      return true;
    }
    if (msg.cmd === 'run.status') {
      restored.then(async () => {
        const token = run.runId;
        if (run.tabId != null && ['running', 'paused'].includes(run.phase)) {
          const status = await sendTab(run.tabId, { cmd: 'getStatus' });
          if (token === run.runId && status?.runToken === token && run.phase !== 'stopping' &&
              status.seq >= (run.lastStatus?.seq || 0)) {
            rememberStatus(status);
            persistRunSoon();
          }
        }
        sendResponse(statusForPopup());
      });
      return true;
    }
    if (msg.cmd === 'config.save') {
      const cfg = PURE.normalizeConfig(msg.cfg);
      chrome.storage.local.set({ cfg }, () => {
        if (chrome.runtime.lastError) { sendResponse({ ok: false, error: chrome.runtime.lastError.message }); return; }
        run.cfg = cfg; persistRunSoon();
        sendTab(run.tabId, { cmd: 'saveCfg', cfg }).then(() => sendResponse({ ok: true }));
      });
      return true;
    }
    if (['attempt.arm', 'attempt.cancel', 'trustedClick', 'trustedHover', 'trustedWheel', 'trustedType', 'trustedKey', 'detachDebugger'].includes(msg.cmd) &&
        (senderTabId !== run.tabId || msg.runToken !== run.runId || (msg.cmd !== 'detachDebugger' && !inputAllowed(tabId, msg.runToken)))) {
      sendResponse({ ok: false, error: 'cancelled' }); return;
    }
    if (msg.cmd === 'attempt.arm') {
      if (tabId == null) { sendResponse({ ok: false, error: 'no_tab' }); return; }
      (async () => {
        if (recovering.has(tabId)) await recovering.get(tabId).task;
        if (!inputAllowed(tabId, msg.runToken)) return { ok: false, error: 'cancelled' };
        armed.set(tabId, { attemptId: String(msg.attemptId || ''), cardId: String(msg.cardId || ''), kind: msg.kind === 'unblock' ? 'unblock' : 'like', runToken: msg.runToken, armedAt: Date.now() });
        return { ok: true };
      })().then(sendResponse);
      return true;
    }
    if (msg.cmd === 'attempt.cancel') {
      if (armed.get(tabId)?.attemptId === msg.attemptId) armed.delete(tabId);
      sendResponse({ ok: true }); return;
    }
    if (msg.cmd === 'trustedHover') {
      queueInput(tabId, msg.runToken, alive => guardedHover(tabId, msg.expected || {}, alive)).then(sendResponse, e => sendResponse({ ok: false, error: String(e) })); return true;
    }
    if (msg.cmd === 'trustedClick') {
      if (tabId == null) { sendResponse({ ok: false, error: 'no_tab' }); return; }
      queueInput(tabId, msg.runToken, alive => guardedClick(tabId, msg.expected || {}, alive)).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
      return true;
    }
    if (msg.cmd === 'trustedWheel' || msg.cmd === 'trustedType' || msg.cmd === 'trustedKey') {
      if (tabId == null) { sendResponse({ ok: false, error: 'no_tab' }); return; }
      const task = queueInput(tabId, msg.runToken, alive => msg.cmd === 'trustedWheel' ? trustedWheel(tabId, Number(msg.x), Number(msg.y), Number(msg.deltaY), msg.expected, alive) : msg.cmd === 'trustedType' ? trustedType(tabId, msg.text, alive) : trustedKey(tabId, msg.key, alive));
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
    if (msg.cmd === 'detachDebugger') {
      if (run.phase !== 'stopping') run.phase = msg.paused ? 'paused' : 'stopped';
      cancelRecovery(tabId);
      detach(tabId).then(() => sendResponse({ ok: true }), error => sendResponse({ ok: false, error: String(error) })); return true;
    }
  });
})();

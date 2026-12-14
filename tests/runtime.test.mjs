import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const event = () => { const listeners = []; return { addListener: fn => listeners.push(fn), fire: (...args) => listeners.forEach(fn => fn(...args)), listeners }; };

function clock() {
  let now = 0, serial = 0;
  const epoch = Date.now();
  const timers = new Map();
  return {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [epoch + now])); }
      static now() { return epoch + now; }
    },
    performance: { now: () => now },
    setTimeout(fn, delay = 0) { const id = ++serial; timers.set(id, { fn, at: now + Math.max(0, delay) }); return id; },
    clearTimeout(id) { timers.delete(id); },
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        await flush();
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]); now = next[1].at; next[1].fn();
      }
      now = end; await flush();
    }
  };
}

function worker(options = {}) {
  const time = clock(), commands = [], tabMessages = [], stored = {};
  const runtime = { onMessage: event(), onConnect: event(), lastError: null };
  let attachCallback, commandCallback, failRelease = options.failRelease;
  const chrome = {
    runtime,
    storage: { local: { set: (v, cb) => { Object.assign(stored, v); cb?.(); } }, session: { get: (_, cb) => cb(options.sessionData || {}), set() {} } },
    tabs: { query: (_, cb) => cb([{ id: 7, url: 'https://pure.app/app/ru/feed' }]), onRemoved: event(),
      sendMessage: (id, msg, cb) => { tabMessages.push(msg); cb?.({ onFeed: true, onBlocklist: !!options.onBlocklist, phase: msg.cmd === 'stop' ? 'stopped' : 'searching', running: msg.cmd !== 'stop', runToken: msg.runToken, session: 5 }); } },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    debugger: { onEvent: event(), onDetach: event(),
      attach: (_, version, cb) => { commands.push('attach'); options.disconnectWithoutEvent = false; if (options.alreadyAttached) { runtime.lastError = { message: 'Another debugger is already attached to this tab' }; cb(); runtime.lastError = null; return; } if (options.attachFailures > 0) { options.attachFailures--; runtime.lastError = { message: 'connection unavailable' }; cb(); runtime.lastError = null; } else if (options.slowAttach) attachCallback = cb; else cb(); },
      detach: (_, cb) => { commands.push('detach'); cb(); },
      sendCommand: (_, method, params, cb) => {
        commands.push({ method, ...params });
        if (options.disconnectWithoutEvent) { runtime.lastError = { message: 'Debugger is not attached' }; cb(); runtime.lastError = null; return; }
        if (options.holdCommand && params.type === options.holdCommand) { commandCallback = cb; return; }
        if (params.type === 'mousePressed' && options.failPress || params.type === 'mouseReleased' && failRelease) {
          failRelease = false; runtime.lastError = { message: 'input failed' }; cb(); runtime.lastError = null; return;
        }
        if (method === 'Runtime.evaluate') cb({ result: { value: options.covered ? { ok: false, reason: 'covered' } : { ok: true, x: 51, y: 62 } } });
        else cb({});
      }
    }
  };
  const context = vm.createContext({ chrome, console: { log() {} }, ...time });
  context.importScripts = (...names) => names.forEach(name => vm.runInContext(source(name), context));
  vm.runInContext(source('background.js'), context);
  const message = (msg, fromTab = false) => new Promise(resolve => runtime.onMessage.listeners[0](msg, fromTab ? { tab: { id: 7 } } : {}, resolve));
  return { message, commands, tabMessages, time, chrome, stored, finishAttach: () => attachCallback(), finishCommand: () => commandCallback({}) };
}

function config() {
  const context = vm.createContext({});
  vm.runInContext(source('config.js'), context);
  return context.__PURE;
}

test('production config migrates pacing without touching independent counters/history', () => {
  const pure = config();
  assert.equal(pure.normalizeConfig().intervalMs, 1000);
  for (const corrupt of [null, 'bad', [], 42]) assert.equal(pure.normalizeConfig(corrupt).intervalMs, 1000);
  assert.equal(pure.normalizeConfig().scrollIntervalMs, 600);
  const old = { instant: false, minDelay: 800, maxDelay: 1200, scrollPauseMin: 600, scrollPauseMax: 1400, distance: 'city_moscow', dailyCap: 50 };
  const migrated = pure.normalizeConfig(old);
  assert.equal(migrated.intervalMs, 1000); assert.equal(migrated.scrollIntervalMs, 1000);
  assert.equal(migrated.distance, 'city_moscow'); assert.equal(migrated.dailyCap, 50);
  assert.equal(pure.normalizeConfig({ ...old, instant: true }).intervalMs, 0);
  assert.equal(old.minDelay, 800);
  for (const value of [-1, NaN, Infinity, '', null, 'broken']) assert.equal(pure.normalizeConfig({ pacingSchemaVersion: 4, intervalMs: value }).intervalMs, 1000);
});

test('production monotonic scheduler has no catch-up burst or added delay', () => {
  const { paceRemaining } = config();
  for (const interval of [0, 350, 1000]) {
    assert.equal(paceRemaining(null, interval, 50), 0);
    assert.equal(paceRemaining(100, interval, 100), interval);
    assert.equal(paceRemaining(100, interval, 100 + interval), 0);
    assert.equal(paceRemaining(100, interval, 5000), 0);
    assert.equal(paceRemaining(5000, interval, 5000), interval);
  }
});

test('start connects once before starting content; duplicate start shares connection', async () => {
  const w = worker({ slowAttach: true });
  const first = w.message({ cmd: 'run.start' });
  const duplicate = w.message({ cmd: 'run.start' });
  await flush();
  assert.equal(w.commands.filter(c => c === 'attach').length, 1);
  assert.equal(w.tabMessages.filter(m => m.cmd === 'start').length, 0);
  w.finishAttach(); await Promise.all([first, duplicate]);
  assert.equal(w.tabMessages.filter(m => m.cmd === 'start').length, 1);
  assert.equal(w.commands[1].method, 'Network.enable');
});

test('stop during attach prevents a late start and detaches afterwards', async () => {
  const w = worker({ slowAttach: true });
  const start = w.message({ cmd: 'run.start' }); await flush();
  const stop = w.message({ cmd: 'run.stop' }); await flush();
  w.finishAttach(); await Promise.all([start, stop]);
  assert.equal(w.tabMessages.some(m => m.cmd === 'start'), false);
  assert.equal(w.commands.at(-1), 'detach');
});

test('failed press still releases; a failed release is retried', async () => {
  for (const options of [{ failPress: true }, { failRelease: true }]) {
    const w = worker(options); const run = await w.message({ cmd: 'run.start' });
    await w.message({ cmd: 'trustedClick', expected: { cardId: 'a' }, runToken: run.runId }, true);
    const types = w.commands.filter(c => c.method === 'Input.dispatchMouseEvent').map(c => c.type);
    assert.equal(types[1], 'mousePressed'); assert.equal(types[2], 'mouseReleased');
    if (options.failRelease) assert.equal(types[3], 'mouseReleased');
  }
});

test('stop waits for release and prevents another queued click', async () => {
  const w = worker({ holdCommand: 'mousePressed' }); const run = await w.message({ cmd: 'run.start' });
  const input = { cmd: 'trustedClick', expected: { cardId: 'a' }, runToken: run.runId };
  const click = w.message(input, true); await flush();
  const queued = w.message(input, true); const stop = w.message({ cmd: 'run.stop' }); await flush();
  assert.equal(w.commands.includes('detach'), false);
  w.finishCommand(); await Promise.all([click, queued, stop]);
  assert.equal(w.commands.filter(c => c.type === 'mousePressed').length, 1);
  assert.equal(w.commands.at(-2).type, 'mouseReleased'); assert.equal(w.commands.at(-1), 'detach');
});

test('covered target does not press; stale run token cannot send input', async () => {
  const w = worker({ covered: true }); const run = await w.message({ cmd: 'run.start' });
  const covered = await w.message({ cmd: 'trustedClick', expected: { cardId: 'a' }, runToken: run.runId }, true);
  assert.equal(covered.blocked, true);
  const stale = await w.message({ cmd: 'trustedClick', expected: { cardId: 'a' }, runToken: run.runId - 1 }, true);
  assert.equal(stale.error, 'cancelled');
  assert.equal(w.commands.some(c => c.type === 'mousePressed'), false);
});

test('only matching armed requests produce network confirmations', async () => {
  const w = worker(); const run = await w.message({ cmd: 'run.start' });
  await w.message({ cmd: 'attempt.arm', attemptId: 'a', cardId: 'profile', runToken: run.runId }, true);
  w.chrome.debugger.onEvent.fire({ tabId: 7 }, 'Network.requestWillBeSent', { requestId: 'r', request: { method: 'POST', url: 'https://pure.app/users/profile/reactions/sent/likes' } });
  w.chrome.debugger.onEvent.fire({ tabId: 7 }, 'Network.responseReceived', { requestId: 'r', response: { status: 201 } });
  const result = w.tabMessages.filter(m => m.cmd === 'network.likeResult');
  assert.deepEqual(result.map(m => m.phase), ['request_pending', 'confirmed']);
  assert.ok(result.every(m => m.runToken === run.runId));
});

test('blocklist run requires the blocklist and correlates only the intended unblock', async () => {
  const denied = worker();
  assert.equal((await denied.message({ cmd: 'clear.start', categories: [] })).error, 'clear_choose');
  assert.equal((await denied.message({ cmd: 'clear.start', categories: ['casual'] })).ok, true);
  await denied.message({ cmd: 'run.stop' });
  const w = worker({ onBlocklist: true });
  const run = await w.message({ cmd: 'clear.start', categories: ['casual', 'virtual'] });
  assert.equal(run.ok, true);
  assert.deepEqual(Array.from(w.tabMessages.find(m => m.cmd === 'clear.start').categories), ['casual', 'virtual']);
  await w.message({ cmd: 'attempt.arm', kind: 'unblock', attemptId: 'u', cardId: 'profile', runToken: run.runId }, true);
  const fire = (id, method, user) => w.chrome.debugger.onEvent.fire({ tabId: 7 }, 'Network.requestWillBeSent', { requestId: id, request: { method, url: 'https://pure.app/users/' + user + '/reactions/sent/blocking' } });
  fire('wrong-user', 'DELETE', 'other'); fire('wrong-method', 'POST', 'profile');
  assert.equal(w.tabMessages.filter(m => m.cmd === 'network.likeResult').length, 0);
  fire('right', 'DELETE', 'profile');
  w.chrome.debugger.onEvent.fire({ tabId: 7 }, 'Network.responseReceived', { requestId: 'right', response: { status: 204 } });
  assert.deepEqual(w.tabMessages.filter(m => m.cmd === 'network.likeResult').map(m => m.phase), ['request_pending', 'confirmed']);
  assert.equal((await w.message({ cmd: 'run.start' })).error, 'run_busy');
  await w.message({ cmd: 'run.stop' });
});

class Element {
  constructor(tag = 'div', attrs = {}, children = [], y = 50) {
    this.tagName = tag.toUpperCase(); this.attrs = attrs; this.id = attrs.id || ''; this.children = children;
    this.childNodes = children;
    this.isConnected = true; this.disabled = false; this.style = {}; this.y = y; this.textContent = ''; this.nodeType = 1;
    for (const child of children) child.parentElement = this;
  }
  getAttribute(key) { return this.attrs[key] ?? null; }
  setAttribute(key, value) { this.attrs[key] = value; }
  removeAttribute(key) { delete this.attrs[key]; }
  contains(el) { return el === this || this.children.some(c => c.contains(el)); }
  querySelectorAll(selector) {
    const descendants = this.children.flatMap(c => [c, ...c.querySelectorAll('*')]);
    if (selector === '*') return descendants;
    if (selector.includes(',')) return [...new Set(selector.split(',').flatMap(part => this.querySelectorAll(part.trim())))];
    if (['div', 'span', 'p', 'br'].includes(selector)) return descendants.filter(e => e.tagName.toLowerCase() === selector);
    if (selector.startsWith('.')) return descendants.filter(e => (e.attrs.class || '').split(' ').includes(selector.slice(1)));
    if (selector === 'button') return descendants.filter(e => e.tagName === 'BUTTON');
    if (selector.startsWith('button svg path[d^=')) return descendants.filter(e => e.tagName === 'PATH' && (e.getAttribute('d') || '').startsWith(selector.split('\"')[1]));
    if (selector === 'svg path') return descendants.filter(e => e.tagName === 'PATH');
    if (selector === 'svg') return descendants.filter(e => e.tagName === 'SVG');
    if (selector.startsWith('[id^=')) return descendants.filter(e => e.id.startsWith('announcement-animation-'));
    if (selector.startsWith('[data-pure-input=')) return descendants.filter(e => e.getAttribute('data-pure-input') === selector.split('"')[1]);
    return [];
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(tag) { for (let e = this; e; e = e.parentElement) if (e.tagName.toLowerCase() === tag) return e; return null; }
  getBoundingClientRect() { return { x: 10, y: this.y, left: 10, right: 110, top: this.y, bottom: this.y + 30, width: 100, height: 30 }; }
  scrollIntoView() {}
}
function dom(count = 4) {
  const buttons = [], cards = [];
  for (let i = 0; i < count; i++) {
    const path = new Element('path', { d: 'M16.0004 30.7899 rest' });
    const button = new Element('button', {}, [new Element('svg', {}, [path])], 80 + i * 40);
    const card = new Element('div', {}, [new Element('div', { id: 'announcement-animation-card' + i + '-' }), button]);
    buttons.push(button); cards.push(card);
  }
  const list = new Element('div', { id: 'recommendations-list' }, cards);
  Object.assign(list, { scrollHeight: 1000, clientHeight: 600, scrollTop: 0 });
  list.getBoundingClientRect = () => ({ left: 0, right: 600, top: 0, bottom: 600, width: 600, height: 600 });
  const body = new Element('body', {}, [list]);
  const banner = new Element(); banner.textContent = 'ЭТО МЭТЧ!';
  let covered = false, bannerVisible = false, chat = false;
  const doc = {
    addEventListener() {}, removeEventListener() {},
    body, documentElement: { clientWidth: 1000, clientHeight: 800 },
    querySelector(selector) {
      if (selector === '#recommendations-list') return list;
      if (selector.startsWith('iframe')) return null;
      return body.querySelector(selector);
    },
    querySelectorAll(selector) {
      if (selector === 'body *') return bannerVisible ? [banner] : [];
      if (selector.includes('chat-view')) return chat ? [banner] : [];
      return body.querySelectorAll(selector);
    },
    elementFromPoint(x, y) { return covered ? banner : buttons.find(b => y === b.y + 15) || list; }
  };
  return { doc, list, body, buttons, cards, cover(value, showBanner = value) { covered = value; bannerVisible = showBanner; }, chat(value) { chat = value; } };
}

function content(options = {}) {
  const fixture = dom(options.count || 4), time = clock(), listeners = [], observers = new Set(), clicks = [], wheels = [], saved = {};
  let armedId, reads = 0;
  if (options.blocklist) {
    const label = new Element('span'); label.textContent = 'Блоклист';
    const header = new Element('div', {}, [new Element('button', {}, [new Element('svg', {}, [new Element('path', { d: 'M22.1861 8.8656' })])]), new Element('div', {}, [label])]);
    const chips = ['Вся вселенная', 'Ищу'].map(text => {
      const blob = new Element('span', {}, [new Element('svg', {}, [new Element('path', { d: 'M87.6191' })])]);
      const label = new Element('span'); label.textContent = text;
      const chip = new Element('div', {}, [blob, label]); chip.textContent = text; return chip;
    });
    for (const el of [header, ...chips]) { el.parentElement = fixture.body; fixture.body.children.push(el); }
    fixture.list.scrollHeight = fixture.list.clientHeight;
    fixture.buttons.forEach(button => { button.querySelector('svg path').attrs.d = 'M25.1941 14.1793'; });
  }
  const cfg = { pacingSchemaVersion: 4, intervalMs: options.interval ?? 60, scrollIntervalMs: 60, autoFilters: false, dailyCap: options.cap ?? 4 };
  const context = vm.createContext({ console: { log() {}, warn() {} }, document: fixture.doc,
    innerWidth: 1000, innerHeight: 800, location: { href: 'https://pure.app/app/ru/feed', pathname: '/app/ru/feed' },
    navigator: { language: 'ru' }, getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', overflowY: 'auto' }), ...time,
    MutationObserver: class { constructor(cb) { this.cb = cb; } observe() { observers.add(this); } disconnect() { observers.delete(this); } }
  });
  context.window = context;
  const emit = msg => listeners.forEach(listener => listener(msg, {}, () => {}));
  context.chrome = { runtime: { lastError: null, onMessage: { addListener: fn => listeners.push(fn) }, sendMessage(msg, cb) {
    if (msg.cmd === 'attempt.arm') armedId = msg.attemptId;
    if (msg.cmd === 'trustedClick') {
      const guard = context.__PURE.clickPoint(msg.expected, context.__PURE.SEL);
      if (!guard.ok) { cb({ ok: false, blocked: true, error: guard.reason }); return; }
      clicks.push({ at: time.performance.now(), id: msg.expected.cardId || msg.expected.unblockCardId });
      const attemptId = armedId;
      const request = () => { if (!options.noRequest) emit({ cmd: 'network.likeResult', runToken: msg.runToken, attemptId, phase: 'request_pending' }); };
      if (options.requestMs) time.setTimeout(request, options.requestMs); else request();
      if (!options.noResponse) time.setTimeout(() => emit({ cmd: 'network.likeResult', runToken: msg.runToken, attemptId, phase: options.blocked ? 'blocked' : options.failed ? 'network_error' : 'confirmed', status: (options.blocked === true ? 429 : options.blocked) || (options.failed ? 0 : 201) }), (options.requestMs || 0) + (options.networkMs || 0));
      cb({ ok: true, ageMs: 0 }); return;
    }
    if (msg.cmd === 'trustedWheel') { wheels.push(time.performance.now()); fixture.list.scrollTop += msg.deltaY; observers.forEach(o => o.cb([])); }
    if (msg.cmd === 'trustedKey') { fixture.chat(false); observers.forEach(o => o.cb([])); }
    cb?.({ ok: true });
  } }, storage: { local: { get(_, cb) { reads++; cb(options.savedData || { cfg, counters: { total: 42 }, storageSchemaVersion: 3, likedMapV3: { old: { ts: Date.now(), outcome: 'confirmed' } } }); }, set: data => Object.assign(saved, data), remove() {} } } };
  ['config.js', 'selectors.js', 'i18n.js', 'content.js'].forEach(name => vm.runInContext(source(name), context));
  const message = msg => new Promise(resolve => {
    for (const listener of listeners) listener(msg, {}, resolve);
  });
  return { ...fixture, time, clicks, wheels, saved, message, emit, notify: () => observers.forEach(o => o.cb([])), reads: () => reads };
}

test('unblock guard only targets a lock within an open blocklist', () => {
  const fixture = dom(1);
  const label = new Element('span'); label.textContent = 'Блоклист';
  const header = new Element('div', {}, [new Element('button', {}, [new Element('svg', {}, [new Element('path', { d: 'M22.1861 8.8656' })])]), new Element('div', {}, [label])]);
  header.parentElement = fixture.body; fixture.body.children.push(header);
  fixture.buttons[0].querySelector('svg path').attrs.d = 'M25.1941 14.1793 rest';
  const context = vm.createContext({ document: fixture.doc, innerWidth: 1000, innerHeight: 800 });
  vm.runInContext(source('selectors.js'), context);
  const { clickPoint, SEL } = context.__PURE;
  assert.equal(clickPoint({ unblockCardId: 'card0' }, SEL).ok, true);
  fixture.cover(true);
  assert.equal(clickPoint({ unblockCardId: 'card0' }, SEL).reason, 'covered');
  fixture.cover(false); label.textContent = 'Лента';
  assert.equal(clickPoint({ unblockCardId: 'card0' }, SEL).reason, 'blocklist-closed');
  label.textContent = 'Блоклист';
  fixture.buttons[0].querySelector('svg path').attrs.d = 'other icon';
  assert.equal(clickPoint({ unblockCardId: 'card0' }, SEL).reason, 'element-gone');
});

test('shared DOM guard rejects banner, non-card buttons and multi-card ancestors', () => {
  const fixture = dom(2);
  const context = vm.createContext({ document: fixture.doc, innerWidth: 1000, innerHeight: 800 });
  vm.runInContext(source('selectors.js'), context);
  const { cardInfo, clickPoint, SEL } = context.__PURE;
  assert.equal(cardInfo(fixture.buttons[1], SEL).id, 'card1');
  assert.equal(clickPoint({ cardId: 'card1' }, SEL).ok, true);
  fixture.cover(true);
  assert.equal(clickPoint({ cardId: 'card1' }, SEL).reason, 'covered');
  const unrelated = new Element('button'); unrelated.parentElement = fixture.list;
  assert.equal(cardInfo(unrelated, SEL), null);
  fixture.buttons[1].disabled = true; fixture.cover(false);
  assert.equal(clickPoint({ cardId: 'card1' }, SEL).reason, 'disabled');
  fixture.buttons[1].parentElement = fixture.list;
  assert.equal(cardInfo(fixture.buttons[1], SEL), null);
});

for (const interval of [0, 60, 350, 1000]) test(`actual content loop respects ${interval}ms start-to-start pacing`, async () => {
  const c = content({ interval });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: interval, scrollIntervalMs: 60, autoFilters: false, dailyCap: 4 }, runToken: 1 });
  await c.time.tick(interval * 4 + 1);
  assert.deepEqual(c.clicks.map(click => click.at), [0, interval, interval * 2, interval * 3]);
  const status = await c.message({ cmd: 'getStatus' });
  assert.equal(status.session, 4); assert.equal(status.total, 46); assert.equal(c.reads(), 1);
  await c.message({ cmd: 'stop' });
});

test('slow responses do not impose two-request pacing; cap drains confirmations', async () => {
  const c = content({ count: 8, cap: 8, networkMs: 2000 });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, scrollIntervalMs: 60, autoFilters: false, dailyCap: 8 }, runToken: 1 });
  await c.time.tick(500);
  assert.equal(c.clicks.length, 8);
  assert.deepEqual(c.clicks.map(click => click.at), [0, 60, 120, 180, 240, 300, 360, 420]);
  await c.time.tick(2000);
  const status = await c.message({ cmd: 'getStatus' });
  assert.equal(status.session, 8); assert.equal(status.phase, 'cap_reached');
});

test('banner outside the target does not block; covering banner waits without clicking it', async () => {
  const c = content({ cap: 1 }); c.cover(true);
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 1 }, runToken: 1 });
  await flush(); assert.equal(c.clicks.length, 0);
  c.cover(false, true); c.notify(); await c.time.tick(1);
  assert.equal(c.clicks.length, 1);
  await c.message({ cmd: 'stop' });
});

test('chat recovery keeps the session; stop invalidates late results', async () => {
  const c = content({ networkMs: 2000 });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 4 }, runToken: 1 });
  await c.time.tick(1); c.chat(true); c.notify(); await c.time.tick(60);
  assert.equal(c.clicks.length, 2);
  await c.message({ cmd: 'stop' }); await c.time.tick(2500);
  assert.equal(c.clicks.length, 2);
  assert.equal((await c.message({ cmd: 'getStatus' })).session, 0);
});

test('HTTP 429 pauses actual content and prevents subsequent likes', async () => {
  const c = content({ blocked: true });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false }, runToken: 1 });
  await c.time.tick(500);
  assert.equal(c.clicks.length, 1);
  assert.equal((await c.message({ cmd: 'getStatus' })).paused, true);
});

test('blocklist navigation follows menu, profile and view controls', async () => {
  const block = source('content.js');
  const fn = block.slice(block.indexOf('  async function openBlocklist('), block.indexOf('  function clearTargets()'));
  let stage = 'feed', viewAttempts = 0;
  const menu = { querySelectorAll: () => [{ getAttribute: () => 'M30.5312 10H1.46875' }] };
  const profile = { textContent: 'ПРОФИЛЬ' };
  const view = {};
  const label = { textContent: 'Блоклист', parentElement: { tagName: 'P', parentElement: { querySelector: () => view } } };
  const context = vm.createContext({
    SEL: { menuPathPrefix: 'M30.5312 10H1.46875', feedListSelector: '#recommendations-list' },
    document: { querySelectorAll: selector => selector === 'a' ? (stage === 'menu' ? [profile] : []) : selector === 'button' ? [menu] : selector === 'span' && stage === 'profile' ? [label] : [], querySelector: () => ({}) },
    onBlocklist: () => stage === 'blocklist', hasVisibleRect: () => true, engineAlive: () => true,
    clickTrusted: async el => { if (el === menu) stage = 'menu'; else if (el === profile) stage = 'profile'; else if (el === view) { if (++viewAttempts === 1) return { ok: false, blocked: true, error: 'covered' }; stage = 'blocklist'; } return { ok: true }; },
    waitForChange: async () => {}, sleep: async () => {}, Date
  });
  vm.runInContext(fn, context);
  assert.equal(await context.openBlocklist(1), true);
  assert.equal(stage, 'blocklist');
  assert.equal(viewAttempts, 2);
});

test('multiple category selection respects the marked Pure options', async () => {
  const block = source('content.js');
  const fn = block.slice(block.indexOf('  async function setClearCategories('), block.indexOf('  async function runClear('));
  const keys = ['casual', 'serious', 'virtual', 'everything'];
  let selected = new Set(['casual', 'everything']);
  const rows = keys.map(key => ({ key, textContent: key }));
  const chip = { querySelectorAll: () => rows };
  const clicked = [];
  const context = vm.createContext({
    clearLabels: Object.fromEntries(keys.map(key => [key, [key]])), findFilterChips: () => [null, chip],
    clearChipCount: () => selected.size, getComputedStyle: row => ({ fontFamily: selected.has(row.key) ? 'Figgins Sans Bold' : 'Figgins Sans', fontWeight: '400' }),
    hoverTrusted: async () => true, engineAlive: () => true, waitForChange: async () => {}, sleep: async () => {},
    clickTrusted: async row => { clicked.push(row.key); if (selected.has(row.key)) selected.delete(row.key); else selected.add(row.key); return { ok: true }; }
  });
  vm.runInContext(fn, context);
  assert.equal(await context.setClearCategories(['casual', 'everything'], 1), true);
  assert.equal(clicked.length, 0);
  assert.equal(await context.setClearCategories(['casual', 'virtual'], 1), true);
  assert.deepEqual([...selected].sort(), ['casual', 'virtual']);
  assert.equal(await context.setClearCategories(keys, 1), true);
  assert.equal(selected.size, 0);
  selected = new Set(['casual']); context.clearChipCount = () => 2;
  assert.equal(await context.setClearCategories(['casual'], 1), false);
});

test('blocklist cleanup counts only confirmed unblocks and stops on failure', async () => {
  const c = content({ blocklist: true, count: 2 });
  await c.message({ cmd: 'clear.start', categories: ['casual', 'serious', 'virtual', 'everything'], runToken: 1 });
  await c.time.tick(6000);
  const status = await c.message({ cmd: 'getStatus' });
  assert.deepEqual(c.clicks.map(click => click.id), ['card0', 'card1']);
  assert.equal(status.clearCount, 2);
  assert.equal(status.running, false);
  assert.equal(status.total, 42);

  const failed = content({ blocklist: true, count: 2, blocked: 429 });
  await failed.message({ cmd: 'clear.start', categories: ['casual', 'serious', 'virtual', 'everything'], runToken: 1 });
  await failed.time.tick(6000);
  const stopped = await failed.message({ cmd: 'getStatus' });
  assert.equal(failed.clicks.length, 1);
  assert.equal(stopped.clearCount, 0);
  assert.equal(stopped.running, false);
  assert.ok(stopped.lastError);
});

test('unblock queue reports responses and cancels remaining entries on stop', async () => {
  const c = content({ blocklist: true, count: 2, networkMs: 1000 });
  await c.message({ cmd: 'clear.start', categories: ['casual', 'serious', 'virtual', 'everything'], runToken: 1 });
  await c.time.tick(1501);
  let status = await c.message({ cmd: 'getStatus' });
  assert.deepEqual(Array.from(status.clearQueue, item => item.phase), ['pending', 'queued']);
  assert.equal(status.clearCount, 0);
  await c.time.tick(1000);
  status = await c.message({ cmd: 'getStatus' });
  assert.equal(status.clearQueue[0].phase, 'confirmed');
  assert.equal(status.clearCount, 1);
  await c.message({ cmd: 'stop' });
  status = await c.message({ cmd: 'getStatus' });
  assert.equal(status.clearQueue[1].phase, 'cancelled');
  assert.equal(status.queue.length, 0);

  const failed = content({ blocklist: true, count: 2, blocked: 429 });
  await failed.message({ cmd: 'clear.start', categories: ['casual', 'serious', 'virtual', 'everything'], runToken: 1 });
  await failed.time.tick(1501);
  const stopped = await failed.message({ cmd: 'getStatus' });
  assert.deepEqual(Array.from(stopped.clearQueue, item => item.phase), ['error', 'cancelled']);
  assert.equal(stopped.clearCount, 0);
});

test('restarting blocklist cleanup keeps scroll position and skips confirmed profiles', async () => {
  const options = { blocklist: true, count: 2, networkMs: 1000 };
  const c = content(options);
  const categories = ['casual', 'serious', 'virtual', 'everything'];
  await c.message({ cmd: 'clear.start', categories, runToken: 1 });
  await c.time.tick(2501);
  await c.message({ cmd: 'stop' });
  c.list.scrollTop = 123;
  await c.message({ cmd: 'clear.start', categories, runToken: 2 });
  await c.time.tick(1501);
  assert.equal(c.list.scrollTop, 123);
  assert.deepEqual(c.clicks.map(click => click.id), ['card0', 'card1']);
  await c.message({ cmd: 'stop' });

  const failedOptions = { blocklist: true, count: 2, blocked: 429 };
  const failed = content(failedOptions);
  await failed.message({ cmd: 'clear.start', categories, runToken: 1 });
  await failed.time.tick(1501);
  failed.list.scrollTop = 123;
  failedOptions.blocked = false;
  await failed.message({ cmd: 'clear.start', categories, runToken: 2 });
  await failed.time.tick(1501);
  assert.equal(failed.list.scrollTop, 123);
  assert.deepEqual(failed.clicks.map(click => click.id), ['card0', 'card0']);
  await failed.message({ cmd: 'stop' });
});

test('stop snapshot keeps real completed counters for the next popup', async () => {
  const w = worker(); await w.message({ cmd: 'run.start' });
  const stopped = await w.message({ cmd: 'run.stop' });
  assert.equal(stopped.session, 5);
  assert.equal((await w.message({ cmd: 'run.status' })).session, 5);
});

test('full queue resumes at the current time without catching up missed slots', async () => {
  const c = content({ count: 40, cap: 40, networkMs: 5000 });
  c.buttons.forEach((button, i) => { button.y = 80 + i * 10; });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 40 }, runToken: 1 });
  await c.time.tick(4999); assert.equal(c.clicks.length, 32);
  await c.time.tick(1); assert.equal(c.clicks.length, 33); assert.equal(c.clicks[32].at, 5000);
  await c.time.tick(59); assert.equal(c.clicks.length, 33);
  await c.time.tick(1); assert.equal(c.clicks.length, 34); assert.equal(c.clicks[33].at, 5060);
  await c.message({ cmd: 'stop' });
});

test('garbage collector drops expired/corrupt entries, caps size, retains useful likes', () => {
  const pure = config(), now = 100000000;
  const saved = { fresh: { ts: now - 10, outcome: 'confirmed' }, already: { ts: now - 20, outcome: 'already' }, old: { ts: now - 86400000, outcome: 'confirmed' }, future: { ts: now + 10, outcome: 'confirmed' }, bad: { ts: 'x' }, uncertain: { ts: now - 30, outcome: 'unknown' } };
  assert.deepEqual(Object.keys(pure.cleanLikedCache(saved, now)), ['fresh', 'already']);
  const many = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => ['id' + i, { ts: now - i, outcome: 'confirmed' }]));
  const clean = pure.cleanLikedCache(many, now);
  assert.equal(Object.keys(clean).length, 5000); assert.ok(clean.id0); assert.equal(clean.id5999, undefined);
});

test('queue reports each like and expires finished rows without persistent profile text', async () => {
  const c = content({ cap: 1, networkMs: 1000 });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 1 }, runToken: 1 });
  await c.time.tick(1);
  assert.equal((await c.message({ cmd: 'getStatus' })).queue[0].phase, 'pending');
  await c.time.tick(1000);
  assert.equal((await c.message({ cmd: 'getStatus' })).queue[0].phase, 'confirmed');
  await c.time.tick(4000);
  assert.equal((await c.message({ cmd: 'getStatus' })).queue.length, 1);
  await c.time.tick(1000);
  assert.equal((await c.message({ cmd: 'getStatus' })).queue.length, 0);
  assert.equal('queue' in c.saved, false);
});

test('description extraction omits sibling metadata and preserves the author’s words', () => {
  const context = vm.createContext({ document: {} });
  vm.runInContext(source('selectors.js'), context);
  const goal = new Element('span'); goal.textContent = 'Без обязательств';
  const metadata = new Element('span'); metadata.textContent = '21 км, онлайн';
  const goalBox = new Element('div', {}, [goal]); goalBox.childNodes = [{ nodeType: 3, textContent: '.' }, goal];
  const description = new Element('div', { class: 'sc-jvIDnw' }, [goalBox, metadata]);
  description.childNodes = [{ nodeType: 3, textContent: 'EN / ES учу языки. Работаю онлайн и люблю прогулки.' }, goalBox, metadata];
  const badges = new Element('div', {}, [new Element('br')]); badges.childNodes = [{ nodeType: 3, textContent: 'Пьюр Гуру, Москва' }, ...badges.children];
  const root = new Element('div', {}, [description, badges]);
  const summary = context.__PURE.profileSummary(root);
  assert.equal(summary.description, 'EN / ES учу языки. Работаю онлайн и люблю прогулки.');
  assert.equal(summary.icon, '🍭');
  description.childNodes = [goalBox, metadata];
  assert.equal(context.__PURE.profileSummary(root).description, '');
});

test('actual scroll loop uses 60ms starts without applying a wheel twice', async () => {
  const c = content({ count: 1 }); c.list.scrollHeight = 10000;
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, scrollIntervalMs: 60, autoFilters: false, dryRun: true }, runToken: 1 });
  await c.time.tick(181);
  assert.deepEqual(c.wheels, [0, 60, 120, 180]);
  assert.equal((await c.message({ cmd: 'getStatus' })).diagnostics.actualScrollIntervalMs, 60);
  await c.message({ cmd: 'stop' });
});

test('config save reports storage errors rather than announcing success', async () => {
  const w = worker();
  w.chrome.storage.local.set = (_, cb) => { w.chrome.runtime.lastError = { message: 'quota exceeded' }; cb(); w.chrome.runtime.lastError = null; };
  const response = await w.message({ cmd: 'config.save', cfg: { pacingSchemaVersion: 4, intervalMs: 60 } });
  assert.equal(response.ok, false); assert.equal(response.error, 'quota exceeded');
});

test('extension version matches package and popup version', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, pkg.version);
  assert.ok(source('popup.html').includes('v' + manifest.version));
});

test('toolbar keeps the built-in popup and its icons are local symbols', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.action.default_popup, 'src/popup.html');
  assert.doesNotMatch(source('background.js'), /action\.onClicked|windows\.create/);
  const html = source('popup.html');
  const ids = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map(match => match[1]));
  const references = [...html.matchAll(/<use href="([^"]+)"/g)].map(match => match[1]);
  assert.ok(references.length > 0);
  for (const reference of references) assert.ok(reference.startsWith('#') && ids.has(reference.slice(1)), reference);
  assert.doesNotMatch(source('popup.css'), /max-width:100vw/);
});

test('resume after a failed connection starts content that was never paused', async () => {
  const w = worker();
  w.chrome.debugger.attach = (_, version, cb) => { w.chrome.runtime.lastError = { message: 'busy debugger' }; cb(); w.chrome.runtime.lastError = null; };
  const failed = await w.message({ cmd: 'run.start' });
  assert.equal(failed.ok, false); assert.match(failed.error, /busy debugger/);
  w.chrome.debugger.attach = (_, version, cb) => cb();
  const resumed = await w.message({ cmd: 'run.resume' });
  assert.equal(resumed.running, true);
  assert.equal(w.tabMessages.filter(message => ['start', 'resume'].includes(message.cmd)).at(-1).cmd, 'start');
});

test('chat backdrop lookup rejects unrelated or interactive siblings', () => {
  const input = new Element('textarea', { id: 'chatInput' });
  const panel = new Element('div', {}, [input]);
  const unrelatedButton = new Element('button');
  const unrelatedBox = new Element('div', {}, [new Element('button')]);
  const backdrop = new Element('div');
  for (const candidate of [backdrop, unrelatedButton, unrelatedBox]) candidate.getBoundingClientRect = () => ({ width: 200, height: 800 });
  const overlay = new Element('div', {}, [panel, unrelatedButton, unrelatedBox, backdrop]);
  const body = new Element('body', {}, [overlay]);
  const context = vm.createContext({ document: { body, querySelector: () => input }, innerHeight: 800,
    getComputedStyle: element => ({ position: element === overlay ? 'absolute' : 'static', backgroundColor: 'rgba(0, 0, 0, 0.7)' }) });
  vm.runInContext(source('selectors.js'), context);
  assert.equal(context.__PURE.chatBackdrop(), backdrop);
  overlay.children.pop();
  assert.equal(context.__PURE.chatBackdrop(), null);
});

test('both popup languages define every visible interface label', () => {
  const html = source('popup.html');
  const keys = [...html.matchAll(/data-i18n(?:-html|-ph|-aria|-label)?="([^"]+)"/g)].map(match => match[1]);
  for (const language of ['ru', 'en']) {
    const context = vm.createContext({ navigator: { language } }); context.window = context;
    vm.runInContext(source('i18n.js'), context);
    for (const key of keys) assert.notEqual(context.__PURE_I18N.t(key), key, language + ':' + key);
  }
});

test('content initialization migrates valid legacy history and preserves totals and location', async () => {
  const c = content({ savedData: { storageSchemaVersion: 2, counters: { total: 321 },
    cfg: { minDelay: 300, maxDelay: 400, scrollPauseMin: 40, scrollPauseMax: 80, distance: 'custom', customCity: 'Tbilisi', instant: false },
    likedMap: { recent: Date.now() - 1000, expired: 0 } } });
  const snapshot = await c.message({ cmd: 'getStatus' });
  assert.equal(snapshot.total, 321);
  assert.equal(c.saved.cfg.intervalMs, 350); assert.equal(c.saved.cfg.scrollIntervalMs, 60);
  assert.equal(c.saved.cfg.customCity, 'Tbilisi'); assert.equal(c.saved.cfg.distance, 'custom');
  assert.equal(c.saved.likedMapV3.recent.outcome, 'confirmed');
  assert.equal('expired' in c.saved.likedMapV3, false);
});

test('unexpected detach reconnects once without starting a new session and retains late confirmations', async () => {
  const w = worker(); const run = await w.message({ cmd: 'run.start' });
  await w.message({ cmd: 'attempt.arm', attemptId: 'slow', cardId: 'card0', runToken: run.runId }, true);
  w.chrome.debugger.onEvent.fire({ tabId: 7 }, 'Network.requestWillBeSent', { requestId: 'slow-r', request: { method: 'POST', url: 'https://pure.app/users/card0/reactions/sent/likes' } });
  w.chrome.debugger.onDetach.fire({ tabId: 7 }, 'canceled_by_user');
  w.chrome.debugger.onDetach.fire({ tabId: 7 }, 'canceled_by_user');
  await flush();
  assert.equal(w.commands.filter(c => c === 'attach').length, 2);
  assert.equal(w.tabMessages.filter(m => m.cmd === 'start').length, 1);
  assert.ok(w.tabMessages.some(m => m.cmd === 'debuggerRestored' && m.runToken === run.runId));
  await w.time.tick(45000);
  w.chrome.debugger.onEvent.fire({ tabId: 7 }, 'Network.responseReceived', { requestId: 'slow-r', response: { status: 201 } });
  assert.ok(w.tabMessages.some(m => m.attemptId === 'slow' && m.phase === 'confirmed'));
  assert.equal((await w.message({ cmd: 'run.status' })).runId, run.runId);
});

test('failed reconnect retries automatically; queued input waits and Stop cancels retries', async () => {
  const options = {}; const w = worker(options); const run = await w.message({ cmd: 'run.start' });
  options.attachFailures = 2;
  w.chrome.debugger.onDetach.fire({ tabId: 7 });
  const click = w.message({ cmd: 'trustedClick', runToken: run.runId, expected: { cardId: 'card0' } }, true);
  await w.time.tick(749);
  assert.equal(w.commands.some(c => c.type === 'mousePressed'), false);
  await w.time.tick(1); assert.equal((await click).ok, true);
  assert.equal(w.commands.filter(c => c === 'attach').length, 4);
  options.attachFailures = 20;
  w.chrome.debugger.onDetach.fire({ tabId: 7 }); await flush();
  const queued = w.message({ cmd: 'trustedClick', runToken: run.runId }, true);
  const stopped = w.message({ cmd: 'run.stop' });
  await Promise.all([queued, stopped]);
  const count = w.commands.length;
  await w.time.tick(60000);
  assert.equal(w.commands.length, count);
});

test('Stop during recovery attachment prevents all later input', async () => {
  const options = {}; const w = worker(options); const run = await w.message({ cmd: 'run.start' });
  options.slowAttach = true;
  w.chrome.debugger.onDetach.fire({ tabId: 7 }); await flush();
  const input = w.message({ cmd: 'trustedClick', runToken: run.runId }, true);
  const stop = w.message({ cmd: 'run.stop' }); await flush();
  w.finishAttach(); await Promise.all([input, stop]);
  assert.equal(w.commands.some(c => c.type === 'mousePressed'), false);
  assert.equal(w.commands.at(-1), 'detach');
});

test('very slow HTTP results remain correlated, count once, and do not pause the engine', async () => {
  const c = content({ networkMs: 45000, count: 3 });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 3 }, runToken: 1 });
  await c.time.tick(15000);
  let status = await c.message({ cmd: 'getStatus' });
  assert.equal(c.clicks.length, 3); assert.equal(status.paused, false); assert.equal(status.pending, 3); assert.equal(status.session, 0);
  await c.time.tick(31000);
  status = await c.message({ cmd: 'getStatus' });
  assert.equal(status.session, 3); assert.equal(status.paused, false); assert.equal(c.clicks.length, 3);
  await c.message({ cmd: 'stop' });
});

test('slow slots release after 30s without discarding responses or producing a catch-up burst', async () => {
  const c = content({ count: 40, networkMs: 45000 });
  c.buttons.forEach((button, i) => { button.y = 80 + i * 10; });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 40 }, runToken: 1 });
  await c.time.tick(29999); assert.equal(c.clicks.length, 32);
  await c.time.tick(1); assert.equal(c.clicks.length, 33); assert.equal(c.clicks[32].at, 30000);
  await c.time.tick(60); assert.equal(c.clicks.length, 34); assert.equal(c.clicks[33].at, 30060);
  await c.time.tick(46000);
  assert.equal((await c.message({ cmd: 'getStatus' })).session, 40);
  assert.equal(new Set(c.clicks.map(c => c.id)).size, 40);
  await c.message({ cmd: 'stop' });
});

test('delayed request creation does not retry the heart or pause', async () => {
  const c = content({ count: 2, requestMs: 4000, networkMs: 1000 });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 2 }, runToken: 1 });
  await c.time.tick(10000);
  assert.equal(c.clicks.length, 2); assert.equal((await c.message({ cmd: 'getStatus' })).session, 2);
  await c.message({ cmd: 'stop' });
});

test('individual network failures continue with other profiles without repeating uncertain likes', async () => {
  const c = content({ count: 3, failed: true });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 0 }, runToken: 1 });
  await c.time.tick(20000);
  const status = await c.message({ cmd: 'getStatus' });
  assert.equal(c.clicks.length, 3); assert.equal(new Set(c.clicks.map(c => c.id)).size, 3);
  assert.equal(status.running, true); assert.equal(status.paused, false); assert.equal(status.session, 0);
  await c.message({ cmd: 'stop' });
});

test('missing responses expire without a session pause and retain daily-limit reservations', async () => {
  const c = content({ count: 4, noResponse: true });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 3 }, runToken: 1 });
  await c.time.tick(301000);
  const status = await c.message({ cmd: 'getStatus' });
  assert.equal(c.clicks.length, 3); assert.equal(status.session, 0); assert.equal(status.paused, false); assert.equal(status.phase, 'cap_reached');
  await c.message({ cmd: 'stop' });
});

test('content reconnection preserves its generation, in-flight results and completed totals', async () => {
  const c = content({ count: 3, networkMs: 1000 });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 2000, autoFilters: false, dailyCap: 3 }, runToken: 1 });
  await c.time.tick(1001);
  c.emit({ cmd: 'debuggerLost', runToken: 1 });
  assert.equal((await c.message({ cmd: 'getStatus' })).paused, false);
  c.emit({ cmd: 'debuggerRestored', runToken: 1, attachMs: 12 });
  await c.time.tick(5000);
  const status = await c.message({ cmd: 'getStatus' });
  assert.equal(status.session, 3); assert.equal(status.runToken, 1); assert.equal(status.diagnostics.attachMs, 12);
  assert.equal(c.clicks.length, 3);
  await c.message({ cmd: 'stop' });
});

test('restored worker reclaims its existing debugger without restarting content', async () => {
  const w = worker({ alreadyAttached: true, sessionData: { pureRun: { tabId: 7, phase: 'running', runId: 12 } } });
  await flush();
  assert.ok(w.tabMessages.some(m => m.cmd === 'debuggerRestored' && m.runToken === 12));
  assert.equal(w.tabMessages.some(m => m.cmd === 'start'), false);
  assert.equal((await w.message({ cmd: 'trustedClick', runToken: 12, expected: { cardId: 'a' } }, true)).ok, true);
  await w.message({ cmd: 'run.stop' });
});

test('lost debugger commands recover even without an onDetach event', async () => {
  const options = {}; const w = worker(options); const run = await w.message({ cmd: 'run.start' });
  options.disconnectWithoutEvent = true;
  const first = await w.message({ cmd: 'trustedClick', runToken: run.runId }, true);
  assert.equal(first.recoverable, true);
  const next = w.message({ cmd: 'trustedClick', runToken: run.runId }, true);
  await w.time.tick(250);
  assert.equal((await next).ok, true);
  assert.equal(w.commands.filter(c => c === 'attach').length, 2);
  await w.message({ cmd: 'run.stop' });
});

test('a missing request proceeds to other profiles after its deadline without repeat clicks', async () => {
  const c = content({ count: 3, noRequest: true, noResponse: true });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false, dailyCap: 0 }, runToken: 1 });
  await c.time.tick(31000);
  const status = await c.message({ cmd: 'getStatus' });
  assert.equal(c.clicks.length, 3); assert.equal(status.running, true); assert.equal(status.paused, false);
  assert.equal(new Set(c.clicks.map(c => c.id)).size, 3);
  await c.message({ cmd: 'stop' });
});

for (const status of [401, 403]) test(`HTTP ${status} still pauses rather than recovering around authorization`, async () => {
  const c = content({ blocked: status });
  await c.message({ cmd: 'start', cfg: { pacingSchemaVersion: 4, intervalMs: 60, autoFilters: false }, runToken: 1 });
  await c.time.tick(500);
  assert.equal(c.clicks.length, 1); assert.equal((await c.message({ cmd: 'getStatus' })).paused, true);
});

test('detach during a press reconnects and releases before any subsequent click', async () => {
  const options = { holdCommand: 'mousePressed' }; const w = worker(options); const run = await w.message({ cmd: 'run.start' });
  const first = w.message({ cmd: 'trustedClick', runToken: run.runId }, true); await flush();
  w.chrome.debugger.onDetach.fire({ tabId: 7 }); await flush();
  assert.ok(w.commands.some(c => c.type === 'mouseReleased'));
  options.holdCommand = null; w.finishCommand(); await first;
  assert.equal((await w.message({ cmd: 'trustedClick', runToken: run.runId }, true)).ok, true);
  const types = w.commands.filter(c => c.method === 'Input.dispatchMouseEvent').map(c => c.type);
  assert.ok(types.indexOf('mouseReleased') < types.lastIndexOf('mousePressed'));
  await w.message({ cmd: 'run.stop' });
});

test('reload ignores idle polls, restores only the active likes run and accepts the fresh sequence', async () => {
  const w = worker();
  const first = await w.message({ cmd: 'run.start', cfg: {} });
  const snapshots = [];
  w.chrome.runtime.onConnect.fire({ name: 'pure-status', onDisconnect: event(), postMessage: msg => snapshots.push(msg.snapshot) });
  const update = (token, seq, session) => w.message({ cmd: 'status.update', snapshot: {
    runToken: token, seq, session, running: true, phase: 'searching', onFeed: true, runMode: 'likes', reservedIds: ['pending-card']
  } }, true);
  await update(first.runId, 120, 21);
  const send = w.chrome.tabs.sendMessage;
  w.chrome.tabs.sendMessage = (id, msg, cb) => msg.cmd === 'getStatus'
    ? cb({ runToken: 0, seq: 1, running: false, onFeed: true }) : send(id, msg, cb);
  assert.equal((await w.message({ cmd: 'run.status' })).session, 21);
  await w.message({ cmd: 'feed.reloaded' }, true);
  const restart = w.tabMessages.at(-1);
  assert.equal(restart.cmd, 'start');
  assert.equal(restart.restore.session, 21);
  assert.equal(restart.restore.reservedIds[0], 'pending-card');
  assert.ok(restart.runToken > first.runId);
  await update(restart.runToken, 2, 22);
  await update(first.runId, 121, 99);
  assert.equal(snapshots.at(-1).session, 22);
  await w.message({ cmd: 'run.stop' });
  await w.message({ cmd: 'feed.reloaded' }, true);
  assert.equal(w.tabMessages.filter(m => m.cmd === 'start').length, 2);
});

test('description without an intent survives changing classes and nested markup', () => {
  const context = vm.createContext({ document: {} });
  vm.runInContext(source('selectors.js'), context);
  for (const tag of ['div','p','span']) {
    const body = new Element(tag);
    body.childNodes = [{ nodeType: 3, textContent: 'Кофе и прогулка' }];
    const box = new Element('div', { class: tag === 'span' ? 'sc-jvIDnw' : 'sc-new' }, [body]);
    const metadata = new Element('div');
    metadata.childNodes = [{ nodeType: 3, textContent: '21 км, онлайн' }];
    const summary = context.__PURE.profileSummary(new Element('div', {}, [box, metadata]));
    assert.equal(summary.description, 'Кофе и прогулка');
    assert.equal(summary.icon, '');
  }
});

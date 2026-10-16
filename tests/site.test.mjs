import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

test('site build reuses extension components and contains no screenshot UI', () => {
  execFileSync(process.execPath, ['build/build.mjs'], { cwd: root });
  for (const file of ['popup.css', 'popup.js', 'config.js', 'i18n.js']) assert.equal(read('dist/demo/' + file), read('src/' + file));
  assert.equal(read('dist/demo/popup.html'), read('src/popup.html').replace('</head>', '<link rel="stylesheet" href="demo.css"></head>').replace('<script src="config.js">', '<script src="demo.js"></script><script src="config.js">'));
  assert.doesNotMatch(read('site/index.html'), /popup-(?:full|compact)\.jpg/);
  assert.match(read('dist/demo/popup.html'), /<script src="demo\.js">/);
  for (const path of ['demo/fonts/Geologica.woff2', 'demo/vendor/gsap.min.js', 'fonts/CabinetGrotesk-Bold.woff2', 'vendor/ScrollTrigger.min.js']) assert.ok(existsSync(new URL('dist/' + path, root)), path);
});

test('web demo drives the actual popup API with sample queue confirmations and stop', async () => {
  const timers = [], messages = [], sizes = [];
  const context = vm.createContext({ URLSearchParams, location: { search: '?lang=en&compact=1', origin: 'http://localhost' },
    queueMicrotask, setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {},
    document: { readyState: 'complete', documentElement: { classList: { contains: () => true } } },
    MutationObserver: class { observe() {} }, parent: { postMessage: data => sizes.push(data) } });
  context.window = context;
  vm.runInContext(read('site/demo.js'), context);
  const runtime = context.chrome.runtime;
  runtime.connect().onMessage.addListener(message => messages.push(message.snapshot));
  const send = message => new Promise(resolve => runtime.sendMessage(message, resolve));
  assert.equal(context.__PURE_DEMO_LANG__, 'en');
  await new Promise(resolve => context.chrome.storage.local.get(['popupCompact'], resolve));
  assert.equal(sizes[0].width, 380);
  assert.equal((await send({ cmd: 'config.save', cfg: { intervalMs: 60 } })).ok, true);
  await send({ cmd: 'run.start' });
  assert.equal(messages.at(-1).queue[0].phase, 'pending');
  timers.shift()();
  assert.equal(messages.at(-1).session, 1);
  assert.equal(messages.at(-1).queue[0].phase, 'confirmed');
  await send({ cmd: 'run.stop' });
  timers.shift()();
  const stopped = await send({ cmd: 'run.status' });
  assert.equal(stopped.running, false); assert.equal(stopped.session, 1);
});

test('compact messages keep the website stage fixed and center the smaller iframe', () => {
  const messages = {};
  const frame = { width: 800, height: 600, dataset: { src: 'demo/popup.html?lang=ru' }, style: {}, contentWindow: {} };
  const wrapper = { dataset: { width: '800', height: '600' }, clientWidth: 640, clientHeight: 480,
    closest: () => null, querySelector: () => frame };
  const context = vm.createContext({ URL, URLSearchParams, navigator: { language: 'ru' },
    location: { href: 'https://example.com/?lang=ru', origin: 'https://example.com' }, history: { replaceState() {} },
    document: { documentElement: {}, querySelectorAll: selector => selector === '.extension-demo' ? [wrapper] : [], querySelector: () => ({ addEventListener() {} }) },
    matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} },
    setTimeout: () => 1, clearTimeout() {}, addEventListener: (type, callback) => { messages[type] = callback; } });
  context.window = context;
  vm.runInContext(read('site/app.js'), context);
  const size = (width, overrides = {}) => messages.message({ origin: 'https://example.com', source: frame.contentWindow,
    data: { type: 'pure-demo-size', width, animate: true }, ...overrides });
  size(800); size(380);
  assert.equal(wrapper.dataset.width, '800'); assert.equal(wrapper.dataset.height, '600');
  assert.equal(frame.width, 380); assert.equal(frame.height, 440);
  assert.equal(frame.style.transform, 'translate(168px, 64px) scale(0.8)');
  assert.equal(frame.style.transition, 'transform 150ms var(--ease-in-out)');
  size(800, { origin: 'https://untrusted.example' }); assert.equal(frame.width, 380);
  size(800, { source: {} }); assert.equal(frame.width, 380);
  size(800); assert.equal(frame.style.transform, 'translate(0px, 0px) scale(0.8)');
});

test('demo transition cancels stale toggles and skips motion for keyboard or reduced motion', () => {
  let serial = 0, reduce = false;
  const timers = new Map(), classes = new Set();
  const context = vm.createContext({ URLSearchParams, location: { search: '', origin: 'https://example.com' }, queueMicrotask,
    setTimeout: (fn, delay) => { timers.set(++serial, { fn, delay }); return serial; }, clearTimeout: id => timers.delete(id),
    requestAnimationFrame: fn => fn(), cancelAnimationFrame() {}, matchMedia: () => ({ matches: reduce }), parent: { postMessage() {} },
    document: { querySelector: () => ({ classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name), remove: name => classes.delete(name) } }) } });
  context.window = context;
  vm.runInContext(read('site/demo.js'), context);
  const commits = [];
  context.__PURE_DEMO_TRANSITION__(() => commits.push('stale'), { detail: 1 });
  context.__PURE_DEMO_TRANSITION__(() => commits.push('latest'), { detail: 1 });
  assert.equal(timers.size, 1); assert.ok(classes.has('demo-switching'));
  const [id, timer] = [...timers][0]; timers.delete(id); assert.equal(timer.delay, 100); timer.fn();
  assert.deepEqual(commits, ['latest']); assert.equal(classes.size, 0);
  context.__PURE_DEMO_TRANSITION__(() => commits.push('keyboard'), { detail: 0 });
  reduce = true;
  context.__PURE_DEMO_TRANSITION__(() => commits.push('reduced'), { detail: 1 });
  assert.deepEqual(commits, ['latest', 'keyboard', 'reduced']); assert.equal(timers.size, 0);
});

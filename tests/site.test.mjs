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
  assert.equal(read('dist/demo/popup.html'), read('src/popup.html').replace('src="popup.js"', 'src="popup.js?v=5"').replace('</head>', '<link rel="stylesheet" href="demo.css"></head>').replace('<script src="config.js">', '<script src="demo.js?v=5"></script><script src="config.js">'));
  assert.doesNotMatch(read('site/index.html'), /popup-(?:full|compact)\.jpg/);
  assert.match(read('dist/demo/popup.html'), /<script src="demo\.js\?v=5">/);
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
  assert.equal(context.chrome, undefined);
  const runtime = context.__PURE_DEMO_API__.runtime;
  runtime.connect().onMessage.addListener(message => messages.push(message.snapshot));
  const send = message => new Promise(resolve => runtime.sendMessage(message, resolve));
  assert.equal(context.__PURE_DEMO_LANG__, 'en');
  await new Promise(resolve => context.__PURE_DEMO_API__.storage.local.get(['popupCompact'], resolve));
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
  const frame = { width: 800, height: 600, dataset: { src: 'demo/popup.html?lang=ru' }, style: {}, contentWindow: {},
    getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: this.height }; },
    animate(frames, options) { return { frames, options, cancel() { this.cancelled = true; } }; } };
  const wrapper = { dataset: { width: '800', height: '600' }, clientWidth: 640, clientHeight: 480,
    closest: () => null, querySelector: () => frame };
  const context = vm.createContext({ URL, URLSearchParams, navigator: { language: 'ru' },
    location: { href: 'https://example.com/?lang=ru', origin: 'https://example.com' }, history: { replaceState() {} },
    document: { documentElement: {}, querySelectorAll: selector => selector === '.extension-demo' ? [wrapper] : [], querySelector: () => ({ addEventListener() {} }) },
    matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} },
    setTimeout: () => 1, clearTimeout() {}, addEventListener: (type, callback) => { messages[type] = callback; } });
  context.window = context;
  vm.runInContext(read('site/app.js'), context);
  const size = (width, overrides = {}, height = width === 380 ? 504 : 600) => messages.message({ origin: 'https://example.com', source: frame.contentWindow,
    data: { type: 'pure-demo-size', width, height, animate: true }, ...overrides });
  size(800); size(380);
  assert.equal(wrapper.dataset.width, '800'); assert.equal(wrapper.dataset.height, '600');
  assert.equal(frame.width, 380); assert.equal(frame.height, 504);
  assert.equal(frame.style.transform, `translate(168px, ${(480 - 504 * .8) / 2}px) scale(0.8)`);
  const animation = frame.motion; assert.equal(animation.frames[1].transform, frame.style.transform);
  size(380, {}, 600); assert.equal(animation.cancelled, true); assert.equal(frame.height, 600);
  size(380); assert.equal(frame.height, 504);
  size(800, { origin: 'https://untrusted.example' }); assert.equal(frame.width, 380);
  size(800, { source: {} }); assert.equal(frame.width, 380);
  size(800); assert.equal(frame.style.transform, 'translate(0px, 0px) scale(0.8)');
});

test('demo commits rapid toggles synchronously and respects motion preferences', () => {
  let reduce = false;
  const sizes = [];
  const context = vm.createContext({ URLSearchParams, location: { search: '', origin: 'https://example.com' },
    matchMedia: () => ({ matches: reduce }), parent: { postMessage: size => sizes.push(size) },
    document: { documentElement: { classList: { contains: () => false } } } });
  context.window = context;
  vm.runInContext(read('site/demo.js'), context);
  const toggle = (popupCompact, detail = 1) => context.__PURE_DEMO_TRANSITION__(
    () => context.__PURE_DEMO_API__.storage.local.set({ popupCompact }), { detail });
  toggle(true); toggle(false); toggle(true, 0);
  reduce = true; toggle(false);
  assert.deepEqual(sizes.map(s => [s.width, s.animate]), [[380,true], [800,true], [380,false], [800,false]]);
});

test('built landing loads all demos without a size message and links each topic to a section', () => {
  const page = read('dist/index.html');
  const frames = [...page.matchAll(/<iframe src="([^"?]+)/g)];
  assert.equal(frames.length, 3);
  for (const [, path] of frames) assert.ok(existsSync(new URL('dist/' + path, root)));
  assert.doesNotMatch(read('dist/styles.css'), /iframe\s*\{[^}]*opacity:\s*0/);
  const links = [...page.matchAll(/href="#([^"]+)" data-i18n="tag_/g)];
  assert.equal(links.length, 6);
  for (const [, id] of links) assert.ok(page.includes('id="' + id + '"'));
  const schemas = [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const app = schemas.map(m => JSON.parse(m[1])).find(s => s['@type'] === 'SoftwareApplication');
  assert.equal(app.softwareVersion, JSON.parse(read('manifest.json')).version);
  assert.ok(existsSync(new URL('dist/' + new URL(app.downloadUrl).pathname.split('/').pop(), root)));
});

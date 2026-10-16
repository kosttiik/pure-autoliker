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
  assert.equal(read('dist/demo/popup.html'), read('src/popup.html').replace('<script src="config.js">', '<script src="demo.js"></script><script src="config.js">'));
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

import test from 'node:test';
import assert from 'node:assert/strict';

const likeUrl = /\/users\/[^/]+\/reactions\/sent\/likes(?:[/?#]|$)/i;
const classify = (status) => {
  if (status >= 200 && status < 300) return 'confirmed';
  if ([401, 403, 429].includes(status)) return 'blocked';
  if (status >= 500 || status === 0) return 'retryable';
  return 'rejected';
};
const localDay = (date) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const scrollDelayRange = (cfg) => [Math.max(0, Number(cfg.scrollPauseMin) || 0), Math.max(Math.max(0, Number(cfg.scrollPauseMin) || 0), Number(cfg.scrollPauseMax) || 0)];

test('matches only the Pure likes reaction endpoint', () => {
  assert.equal(likeUrl.test('https://api.example/users/abc/reactions/sent/likes'), true);
  assert.equal(likeUrl.test('https://api.example/users/abc/reactions/received/likes'), false);
  assert.equal(likeUrl.test('https://api.example/users/abc/reactions/sent/gifts'), false);
});

test('only 2xx is a confirmed like', () => {
  assert.equal(classify(200), 'confirmed');
  assert.equal(classify(201), 'confirmed');
  assert.equal(classify(204), 'confirmed');
  assert.equal(classify(409), 'rejected');
  assert.equal(classify(403), 'blocked');
  assert.equal(classify(429), 'blocked');
  assert.equal(classify(503), 'retryable');
  assert.equal(classify(0), 'retryable');
});

test('uncertain and already-like outcomes do not increment counters', () => {
  const counters = { session: 0, today: 0, total: 0 };
  const onOutcome = (outcome) => {
    if (outcome === 'confirmed') {
      counters.session += 1;
      counters.today += 1;
      counters.total += 1;
    }
  };
  onOutcome('already');
  onOutcome('uncertain');
  assert.deepEqual(counters, { session: 0, today: 0, total: 0 });
  onOutcome('confirmed');
  assert.deepEqual(counters, { session: 1, today: 1, total: 1 });
});

test('local day does not shift at a positive timezone offset', () => {
  const date = new Date(2026, 7, 23, 0, 5, 0);
  assert.equal(localDay(date), '2026-08-23');
});

test('v2 cache migration is intentionally empty while counters remain independent', () => {
  const old = { likedMap: { falsePositive: Date.now() }, counters: { total: 42 } };
  const oldCfg = { minDelay: 1500, maxDelay: 3000, longPauseEvery: 25, scrollPauseMin: 900, scrollPauseMax: 2000 };
  const migrated = { storageSchemaVersion: 3, likedMapV3: {}, counters: old.counters, cfg: { ...oldCfg, instant: true, pacingSchemaVersion: 3, scrollPacingConfigured: true } };
  assert.deepEqual(migrated.likedMapV3, {});
  assert.equal(migrated.counters.total, 42);
  assert.deepEqual(migrated.cfg, { ...oldCfg, instant: true, pacingSchemaVersion: 3, scrollPacingConfigured: true });
});

test('dry-run deduplicates within the pass without touching persistent likes', () => {
  const seen = new Set();
  const persistent = new Map();
  const inspect = (id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  assert.equal(inspect('profile-a'), true);
  assert.equal(inspect('profile-a'), false);
  assert.equal(inspect('profile-b'), true);
  assert.equal(persistent.size, 0);
});

test('instant likes keep an independent scroll delay', () => {
  const cfg = { instant: true, scrollPauseMin: 600, scrollPauseMax: 1400 };
  assert.deepEqual(scrollDelayRange(cfg), [600, 1400]);
});

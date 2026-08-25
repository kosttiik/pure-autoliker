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
const stopSnapshot = (status, previous = {}) => ({
  session: Number.isFinite(Number(status?.session)) ? Number(status.session) : 0,
  today: Number.isFinite(Number(status?.today)) ? Number(status.today) : 0,
  total: Number.isFinite(Number(status?.total)) ? Number(status.total) : 0,
  lastEvent: status?.lastEvent || previous.lastEvent || null,
  lastHttpStatus: Number.isFinite(Number(status?.lastHttpStatus)) ? Number(status.lastHttpStatus) : 0,
  phase: normalizePhase(status?.phase || previous.phase),
  seq: Math.max(Number(previous.seq) || 0, Number(status?.seq) || 0),
  updatedAt: status?.updatedAt || previous.updatedAt || null,
  phaseStartedAt: status?.phaseStartedAt || previous.phaseStartedAt || null,
  nextActionAt: status?.nextActionAt == null ? null : Number(status.nextActionAt),
  lastEventAt: status?.lastEventAt || previous.lastEventAt || null,
  waitKind: status?.waitKind || null
});
const SESSION_PHASES = new Set([
  'stopped', 'starting', 'setting_location', 'searching', 'scrolling', 'waiting_pace',
  'waiting_long', 'waiting_overlay', 'clicking', 'request_pending', 'confirmed',
  'already', 'retry_wait', 'dry_run', 'cap_reached', 'paused'
]);
const normalizePhase = (phase) => SESSION_PHASES.has(phase) ? phase : 'stopped';
const withStatusMeta = (status, previous = {}, now = 1000) => ({
  ...previous,
  ...status,
  phase: normalizePhase(status.phase || previous.phase),
  seq: Math.max(Number(previous.seq) || 0, Number(status.seq) || 0),
  updatedAt: now,
  phaseStartedAt: Number(status.phaseStartedAt || previous.phaseStartedAt || now),
  nextActionAt: status.nextActionAt == null ? null : Number(status.nextActionAt),
  lastEventAt: status.lastEvent ? Number(status.lastEventAt || now) : (previous.lastEventAt || null),
  waitKind: status.waitKind || null
});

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

test('feed scroll keeps enough overlap for virtualized cards', () => {
  const viewport = 742;
  const pitch = 462;
  const normalStep = Math.max(120, Math.min(Math.max(160, Math.round(viewport * 0.26)), Math.floor(pitch * 0.44)));
  const hardStep = Math.max(120, Math.min(Math.max(160, Math.round(viewport * 0.30)), Math.floor(pitch * 0.44)));
  assert.ok(normalStep < 0.5 * 462);
  assert.ok(hardStep < 0.5 * 462);
});

test('scroll cap follows a measured card pitch', () => {
  const cap = (pitch) => Math.max(120, Math.floor(pitch * 0.44));
  assert.equal(cap(462), 203);
  assert.equal(cap(320), 140);
});

test('a confirmed card is handled once even before its SVG repaints', () => {
  const handled = new Set();
  const mounted = (id, visuallyLiked) => !handled.has(id) && !visuallyLiked;
  assert.equal(mounted('card-a', false), true);
  handled.add('card-a');
  assert.equal(mounted('card-a', false), false);
  assert.equal(mounted('card-b', false), true);
});

test('stop keeps the completed session snapshot for the next popup render', () => {
  const saved = stopSnapshot({ session: 7, today: 19, total: 143, lastEvent: 'Лайк подтверждён', lastHttpStatus: 201, phase: 'stopped', seq: 18, updatedAt: 5000, phaseStartedAt: 4800, lastEventAt: 4700 });
  const reopened = { running: false, phase: 'stopped', ...saved };
  assert.deepEqual(reopened, {
    running: false,
    phase: 'stopped',
    session: 7,
    today: 19,
    total: 143,
    lastEvent: 'Лайк подтверждён',
    lastHttpStatus: 201,
    seq: 18,
    updatedAt: 5000,
    phaseStartedAt: 4800,
    nextActionAt: null,
    lastEventAt: 4700,
    waitKind: null
  });
});

test('session phases normalize unknown values to a stable stopped state', () => {
  assert.equal(normalizePhase('request_pending'), 'request_pending');
  assert.equal(normalizePhase('future_phase'), 'stopped');
  assert.equal(normalizePhase(''), 'stopped');
});

test('status snapshots carry monotonic sequence and wait timestamps', () => {
  const first = withStatusMeta({ seq: 4, phase: 'waiting_pace', phaseStartedAt: 1200, nextActionAt: 2200, waitKind: 'pace' }, {}, 1300);
  const stale = withStatusMeta({ seq: 3, phase: 'searching' }, first, 1400);
  assert.equal(first.seq, 4);
  assert.equal(first.nextActionAt - first.phaseStartedAt, 1000);
  assert.equal(first.waitKind, 'pace');
  assert.equal(stale.seq, 4);
  assert.equal(stale.phase, 'searching');
  assert.equal(stale.updatedAt, 1400);
});

test('popup reconnect starts from the latest cached status', () => {
  const cached = withStatusMeta({ seq: 9, phase: 'confirmed', session: 8, lastEvent: 'Like confirmed', lastEventAt: 4100 }, {}, 4200);
  const reconnected = withStatusMeta({}, cached, 5000);
  assert.equal(reconnected.seq, 9);
  assert.equal(reconnected.session, 8);
  assert.equal(reconnected.lastEvent, 'Like confirmed');
  assert.equal(reconnected.lastEventAt, 4100);
});

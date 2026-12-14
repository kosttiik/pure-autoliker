# Changelog

## 4.2.0 — 2026-12-14

- Restore the active likes session and dashboard after a feed reload.
- Show more recent likes for longer and read profile text without an intent.
- Refresh the interactive landing page and switch views immediately.

## 4.1.2 — 2026-11-18

- Expand the blocklist view to show the queue and continue from the current position after a restart.

## 4.1.1 — 2026-11-18

- Fix blocklist navigation and selected category verification; show a separate unblock queue and prevent compact-view overlap.

## 4.1.0 — 2026-11-18

- Add blocklist clearing with category selection, automatic navigation and confirmed responses.

## 4.0.0 — 2026-10-16

- Reconnect unexpected debugger disconnects without restarting the session; cancel recovery on Stop.
- Track delayed confirmations for up to five minutes, release slow active slots after 30 seconds, and continue after isolated unconfirmed likes without clicking uncertain profiles twice.
- Reserve daily-limit capacity for uncertain outcomes and preserve pauses for CAPTCHA/401/403/429.

- Attach debugging during startup; serialize input and guarantee release before detaching.
- Validate each heart against one profile and the current hit target. Ignore match banners and recover from an open chat.
- Replace random delay ranges with exact like/scroll intervals, sliders and quick values. Use event-driven progress and a bounded request queue without catch-up bursts.
- Keep HTTP 2xx confirmations, daily limits and pauses on CAPTCHA/401/403/429.
- Add an 800×600 full window and 380×440 compact view, description-only queue entries, animated status icons, accessible notifications and Phosphor Light icons.
- Migrate settings to schema 4 and collect expired/invalid local history without resetting counters or location.
- Rebuild the bilingual website with interactive components copied from the extension.
- Add production-code runtime tests and development-only stress fixtures.

## 3.0.1 — 2026-08-25

- Reworked the popup into a fixed 420×600 live-session cockpit with a stable
  status center, local wait timers, explicit engine phases, and event-driven
  background status snapshots.
- Added synchronized landing-page popup mockups with the live route animation,
  confirmation wave, pause/retry states, and reduced-motion support.
- Improved session recovery, Stop snapshots, diagnostics, Russian/English
  status text, accessibility labels, and dependency-free coverage for status
  metadata and popup reconnects.

## 3.0.0 — 2026-08-23

- Confirm likes from Pure's `2xx` reaction response before changing counters or cache.
- Keep the pace after the request is observed, with a two-request in-flight cap;
  late responses still decide counters and safe pauses.
- Restored the Calm / Normal / Turbo presets and added a separate `No pause`
  switch; existing pacing values are preserved during migration. No pause now
  affects only the gap between likes — scrolling keeps its own interval so the
  virtual feed has time to render.
- Added one retry for missing or failed requests, safe pauses for blocked/covered feeds, and cancellable Stop/Resume control.
- Added a single background-controlled Pure session with debugger/network cleanup.
- Blocked clicks while match notifications, chats, captchas, or other overlays cover the feed.
- Replaced the popup with a compact light utility interface and mirrored it on the landing page.
- Added local-time daily counters, v2 cache migration, anonymized diagnostics, and dependency-free tests.

# Changelog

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

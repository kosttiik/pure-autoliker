# Pure Auto-Liker 4.2.0

A Chromium extension that likes profiles in the [pure.app](https://pure.app) feed at a fixed interval. The interface follows the browser language: Russian or English.

[Website and interactive demo](https://kosttiik.github.io/pure-autoliker/)

## Install

1. Download and unpack the latest [release](https://github.com/kosttiik/pure-autoliker/releases).
2. Open your browser’s extensions page (`chrome://extensions` in Chrome, `brave://extensions` in Brave).
3. Enable Developer mode, select **Load unpacked**, and choose the folder containing `manifest.json`.
4. Pin the extension. Open the Pure feed and press **Start**.

After updating the files, reload the extension on its extensions page and refresh the Pure tab. Keep the installed folder in place.

## Controls

The full window is 800×600; compact view is 380×504 and leaves more of the feed visible. Both keep Start/Stop and the like queue available without scrolling.

- Set **Like interval, ms** and **Scroll interval, ms** with a slider, exact number or quick value. `0` adds no pause.
- Location can follow the site, use a distance or city, or search for another city.
- **Daily cap** reserves capacity for pending and uncertain likes as well as confirmed likes, so slow responses cannot cause overshoot; `0` disables it.
- **Check without clicks** highlights detected hearts without sending likes.
- **Clear blocklist** opens Pure’s blocklist automatically from the feed. Choose one or more dating-intent categories, confirm, and use Stop whenever needed. All four selected removes the intent filter; other Pure filters remain active. The unblock queue shows request states; the counter includes only confirmed responses, and a failed or unconfirmed request stops the run. Restarting while the blocklist stays open continues from the current position and skips confirmed profiles. Refresh the blocklist afterward to verify it is empty.
- The queue shows the author’s description and dating-intent emoji, with separate sending/confirmation/error icons. Completed rows disappear after 5 seconds (up to 12 completed likes). Profile descriptions are never written to persistent storage.

Intervals measure time between action starts using a monotonic clock. Target checks count towards the interval. Browser scheduling, page loading, overlapping banners and a full request queue can make the actual interval longer. Missed intervals never produce a catch-up burst. Diagnostics include debugger attachment time and observed action intervals.

## Input and confirmations

Pure requires trusted input. The background worker uses `chrome.debugger` to send mouse and wheel events and observe reaction requests. The browser’s debugging banner is expected; leave DevTools closed during a session.

Before each press, the extension finds the heart again, verifies the profile ID, card boundaries and the element under its coordinates. It always attempts to release pressed input before disconnecting. Stop invalidates the session so cancelled work cannot send later clicks or update a subsequent session.

Match notifications are never clicked. A notification outside the target does not interrupt the session; one covering the heart waits for the page to change. If a chat opens, the extension tries Escape, a verified return control or the chat’s backdrop, then finds the feed again. If it cannot return safely, it pauses with a reason.

Counters and deduplication records update only after a matching HTTP 2xx reaction response. Up to 32 recent requests may be in flight. After 30 seconds, a slow request releases its active slot while retaining its confirmation tracking and daily-limit reservation. At most 256 requests are tracked, for up to five minutes each. An isolated timeout, network error or server failure leaves the profile unconfirmed and continues with other profiles; uncertain hearts are not clicked again during that session. CAPTCHA and HTTP 401/403/429 pause the session. Automation can conflict with Pure’s rules; the extension does not bypass site protections.

Unexpected debugger disconnects reconnect automatically in the same session, preserving counters and pending attempts. Failed connections retry after 250 ms, 500 ms, 1 s, 2 s, 4 s, then every 5 s; these are connection-recovery waits, not additional like intervals. Stop cancels recovery. A restored service worker also reclaims its existing debugger connection. Lost response events during a disconnect cannot be reconstructed: only observed HTTP 2xx responses count. An expired Pure login requires signing in again.

## Storage and migration

Settings schema 4 stores `intervalMs` and `scrollIntervalMs`. Existing “No pause” settings become 0 ms; saved ranges migrate to their midpoint. New installations use 1000 ms and 600 ms. Location, counters and confirmed history are retained.

Local history expires after 24 hours and is capped at 5,000 entries. Invalid entries and known obsolete cache keys are removed on initialization and subsequent writes. The live queue stays in memory. No data is sent to an analytics service.

## Development

```sh
npm test
node build/build.mjs
node tests/preview.mjs
```

The development preview is at `http://127.0.0.1:8976/preview?lang=ru&data=demo`. Fixtures include `worst`, `empty`, `one`, and `large`; the fixture switch sits outside the popup. Stop the preview server after use.

The site build copies the extension’s actual popup HTML, CSS, JS, fonts and icons into `dist/demo/`. A browser-only adapter supplies sample data; it never connects to Pure. The web demo and extension therefore share components rather than screenshots or separately maintained markup. Deployments rebuild when either site or extension source changes.

Runtime tests execute production code with substituted browser APIs, DOM fixtures and a controllable clock. They cover input cleanup, attach/stop races, overlays, recovery, pacing, queue backpressure, confirmations, migration and storage errors. Real browser behavior also depends on Pure’s current DOM; inspect `src/selectors.js` if that changes.

## Credits

[Phosphor Light icons](https://github.com/phosphor-icons/core) (MIT), Cabinet Grotesk (Fontshare license), Geologica (OFL), and locally bundled GSAP. License files are included beside their assets. Extension source is GPL-3.0 licensed.

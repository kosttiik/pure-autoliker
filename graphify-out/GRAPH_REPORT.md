# Graph Report - pure-liker  (2026-10-16)

## Corpus Check
- Corpus is ~38,447 words - fits in a single context window. You may not need a graph.

## Summary
- 260 nodes · 527 edges · 17 communities (12 shown, 5 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 11 edges (avg confidence: 0.88)
- Token cost: not available from the agent API

## Community Hubs (Navigation)
- Reaction attempts and counters
- Product behavior and installation
- Production runtime tests
- Debugger and session controller
- Popup controls and queue
- Extension manifest and permissions
- Site build and preview
- Chat and location recovery
- Card and overlay validation
- Engine lifecycle and waits
- Package test commands
- Feed scrolling and geometry
- Website language and motion
- Settings migration and cleanup

## God Nodes (most connected - your core abstractions)
1. `likeOne()` - 21 edges
2. `runPass()` - 16 edges
3. `engineAlive()` - 16 edges
4. `Pure Auto-Liker 4.0.0` - 16 edges
5. `setLocationFilter()` - 13 edges
6. `waitForChange()` - 12 edges
7. `runEngine()` - 12 edges
8. `Element` - 12 edges
9. `4.0.0 release on 2026-10-16` - 12 edges
10. `Bilingual Pure Auto-Liker landing page` - 11 edges

## Surprising Connections (you probably didn't know these)
- `README declares extension source GPL-3.0` --semantically_similar_to--> `Website metadata and footer declare GPL-3.0`  [INFERRED] [semantically similar]
  README.md → site/index.html
- `Number, range and quick-value interval controls` --implements--> `Exact like and scroll intervals`  [EXTRACTED]
  src/popup.html → README.md
- `4.0.0 release on 2026-10-16` --references--> `Session invalidation and input release`  [EXTRACTED]
  CHANGELOG.md → README.md
- `Session status, counters and paged like queue` --implements--> `In-memory like queue with 32 in-flight requests`  [EXTRACTED]
  src/popup.html → README.md
- `Bilingual Pure Auto-Liker landing page` --references--> `Confirmed local history: 24 hours and 5000 entries`  [EXTRACTED]
  site/index.html → README.md

## Import Cycles
- None detected.

## Communities (17 total, 5 thin omitted)

### Community 0 - "Reaction attempts and counters"
Cohesion: 0.13
Nodes (32): armAttempt(), bumpCounters(), cancelAllAttempts(), cancelAttempt(), capReached(), findChipByLabels(), findFilterChips(), findLocationChip() (+24 more)

### Community 1 - "Product behavior and installation"
Cohesion: 0.12
Nodes (32): 4.0.0 release on 2026-10-16, Ignore match notifications and recover chat safely, Daily cap counts confirmed likes; zero disables, Check without clicks highlights hearts, Exact like and scroll intervals, HTTP 2xx reaction confirmations, In-memory like queue with 32 in-flight requests, Confirmed local history: 24 hours and 5000 entries (+24 more)

### Community 2 - "Production runtime tests"
Cohesion: 0.10
Nodes (13): ref_node_assert, ref_node_child_process, ref_node_test, ref_node_vm, clock(), config(), content(), dom() (+5 more)

### Community 3 - "Debugger and session controller"
Cohesion: 0.16
Nodes (26): attach(), broadcastStatus(), cmd(), detach(), findRunTab(), finishDetach(), finishStop(), guardedClick() (+18 more)

### Community 4 - "Popup controls and queue"
Cohesion: 0.17
Nodes (22): connectStatusStream(), fillForm(), formatDuration(), formatWait(), getActiveTab(), hideToast(), localizedStatus(), normalizePhase() (+14 more)

### Community 5 - "Extension manifest and permissions"
Cohesion: 0.09
Nodes (22): action, default_icon, default_popup, default_title, background, service_worker, content_scripts, 128 (+14 more)

### Community 6 - "Site build and preview"
Cohesion: 0.11
Nodes (17): css, DEMO, html, js, OUT, popup, root, SRC (+9 more)

### Community 7 - "Chat and location recovery"
Cohesion: 0.26
Nodes (18): clickTrusted(), closePopups(), engineAlive(), findPopupOption(), fuzzyPopupOption(), openChipMenu(), popupIsOpen(), popupRoot() (+10 more)

### Community 8 - "Card and overlay validation"
Cohesion: 0.24
Nodes (15): captchaVisible(), cardInfo(), chatVisible(), feedDiag(), findLikeTargets(), genericInteractionGate(), hasVisibleRect(), interactionGate() (+7 more)

### Community 9 - "Engine lifecycle and waits"
Cohesion: 0.33
Nodes (9): applyFilters(), autoPause(), cancelSleeps(), clearWait(), detachDebugger(), modeLabel(), nearestTarget(), runEngine() (+1 more)

### Community 10 - "Package test commands"
Cohesion: 0.29
Nodes (6): name, private, scripts, test, type, version

### Community 11 - "Feed scrolling and geometry"
Cohesion: 0.40
Nodes (5): advanceFeed(), cardIds(), getScroller(), observedCardPitch(), trustedWheel()

## Knowledge Gaps
- **42 isolated node(s):** `manifest_version`, `name`, `version`, `description`, `permissions` (+37 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 65 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **What connects `manifest_version`, `name`, `version` to the rest of the system?**
  _42 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Reaction attempts and counters` be split into smaller, more focused modules?**
  _Cohesion score 0.12834224598930483 - nodes in this community are weakly interconnected._
- **Should `Product behavior and installation` be split into smaller, more focused modules?**
  _Cohesion score 0.11895161290322581 - nodes in this community are weakly interconnected._
- **Should `Production runtime tests` be split into smaller, more focused modules?**
  _Cohesion score 0.09852216748768473 - nodes in this community are weakly interconnected._
- **Should `Extension manifest and permissions` be split into smaller, more focused modules?**
  _Cohesion score 0.08695652173913043 - nodes in this community are weakly interconnected._
- **Should `Site build and preview` be split into smaller, more focused modules?**
  _Cohesion score 0.11428571428571428 - nodes in this community are weakly interconnected._
## Integrity and scope

Third-party bundles, fonts and decorative images are excluded. No live profile data is included. Semantic extraction used the host agent; measured token usage was unavailable, so any generated zero token count is a placeholder.

The raw extraction has no missing or dangling endpoints. Graphify merges 68 same-endpoint relationships in its undirected visualization and retains 4 self-loops. See health.json and extraction.json for the uncollapsed evidence; the visualization is an overview rather than an exhaustive call graph.

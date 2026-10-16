# Graph Report - pure-liker  (2026-10-16)

## Corpus Check
- Corpus is ~40,861 words - fits in a single context window. You may not need a graph.

## Summary
- 271 nodes · 560 edges · 17 communities (12 shown, 5 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 12 edges (avg confidence: 0.87)
- Token cost: not available from the agent API

## Community Hubs (Navigation)
- Product behavior and installation
- Production runtime tests
- Debugger and session recovery
- Popup controls and queue
- Extension manifest and permissions
- Feed scrolling and state
- Chat and location recovery
- Site build and preview
- Reaction attempts and counters
- Card and overlay validation
- Engine lifecycle and waits
- Package test commands
- Website language and motion
- Settings migration and cleanup

## God Nodes (most connected - your core abstractions)
1. `likeOne()` - 23 edges
2. `Pure Auto-Liker 4.0.0` - 19 edges
3. `runPass()` - 17 edges
4. `engineAlive()` - 16 edges
5. `4.0.0 release on 2026-10-16` - 15 edges
6. `setLocationFilter()` - 13 edges
7. `waitForChange()` - 12 edges
8. `runEngine()` - 12 edges
9. `Element` - 12 edges
10. `attach()` - 11 edges

## Surprising Connections (you probably didn't know these)
- `README declares extension source GPL-3.0` --semantically_similar_to--> `Website metadata and footer declare GPL-3.0`  [INFERRED] [semantically similar]
  README.md → site/index.html
- `Number, range and quick-value interval controls` --implements--> `Exact like and scroll intervals`  [EXTRACTED]
  src/popup.html → README.md
- `Session status, counters and paged like queue` --implements--> `In-memory like queue and bounded request tracking`  [EXTRACTED]
  src/popup.html → README.md
- `Bilingual Pure Auto-Liker landing page` --references--> `Confirmed local history: 24 hours and 5000 entries`  [EXTRACTED]
  site/index.html → README.md
- `Pure Auto-Liker popup UI v4.0.0` --implements--> `Check without clicks highlights hearts`  [EXTRACTED]
  src/popup.html → README.md

## Import Cycles
- None detected.

## Communities (17 total, 5 thin omitted)

### Community 0 - "Product behavior and installation"
Cohesion: 0.12
Nodes (35): 4.0.0 release on 2026-10-16, Automatic debugger reconnect preserves the same session, Ignore match notifications and recover chat safely, Daily cap reserves pending and uncertain likes; zero disables, 32 recent requests; 256 tracked for up to five minutes, Check without clicks highlights hearts, Exact like and scroll intervals, HTTP 2xx reaction confirmations (+27 more)

### Community 1 - "Production runtime tests"
Cohesion: 0.08
Nodes (13): ref_node_assert, ref_node_child_process, ref_node_test, ref_node_vm, clock(), config(), content(), dom() (+5 more)

### Community 2 - "Debugger and session recovery"
Cohesion: 0.16
Nodes (28): attach(), broadcastStatus(), cancelRecovery(), cmd(), detach(), findRunTab(), finishDetach(), finishStop() (+20 more)

### Community 3 - "Popup controls and queue"
Cohesion: 0.17
Nodes (22): connectStatusStream(), fillForm(), formatDuration(), formatWait(), getActiveTab(), hideToast(), localizedStatus(), normalizePhase() (+14 more)

### Community 4 - "Extension manifest and permissions"
Cohesion: 0.09
Nodes (22): action, default_icon, default_popup, default_title, background, service_worker, content_scripts, 128 (+14 more)

### Community 5 - "Feed scrolling and state"
Cohesion: 0.15
Nodes (22): advanceFeed(), capReached(), cardIds(), findChipByLabels(), findFilterChips(), findLocationChip(), finishAttempt(), getScroller() (+14 more)

### Community 6 - "Chat and location recovery"
Cohesion: 0.20
Nodes (22): applyFilters(), chatVisible(), clickTrusted(), closePopups(), engineAlive(), findPopupOption(), fuzzyPopupOption(), genericInteractionGate() (+14 more)

### Community 7 - "Site build and preview"
Cohesion: 0.11
Nodes (17): css, DEMO, html, js, OUT, popup, root, SRC (+9 more)

### Community 8 - "Reaction attempts and counters"
Cohesion: 0.15
Nodes (19): activeRequests(), armAttempt(), bumpCounters(), cancelAllAttempts(), cancelAttempt(), deferUnconfirmed(), heartDiag(), highlight() (+11 more)

### Community 9 - "Card and overlay validation"
Cohesion: 0.33
Nodes (11): captchaVisible(), cardInfo(), feedDiag(), findLikeTargets(), interactionGate(), isInViewport(), isLikeButton(), isLikedHeart() (+3 more)

### Community 10 - "Engine lifecycle and waits"
Cohesion: 0.39
Nodes (8): autoPause(), cancelSleeps(), clearWait(), detachDebugger(), modeLabel(), nearestTarget(), runEngine(), runPass()

### Community 11 - "Package test commands"
Cohesion: 0.29
Nodes (6): name, private, scripts, test, type, version

## Knowledge Gaps
- **42 isolated node(s):** `manifest_version`, `name`, `version`, `description`, `permissions` (+37 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 68 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `event()` connect `Production runtime tests` to `Popup controls and queue`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **What connects `manifest_version`, `name`, `version` to the rest of the system?**
  _42 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Product behavior and installation` be split into smaller, more focused modules?**
  _Cohesion score 0.11764705882352941 - nodes in this community are weakly interconnected._
- **Should `Production runtime tests` be split into smaller, more focused modules?**
  _Cohesion score 0.08333333333333333 - nodes in this community are weakly interconnected._
- **Should `Extension manifest and permissions` be split into smaller, more focused modules?**
  _Cohesion score 0.08695652173913043 - nodes in this community are weakly interconnected._
- **Should `Site build and preview` be split into smaller, more focused modules?**
  _Cohesion score 0.11428571428571428 - nodes in this community are weakly interconnected._
## Integrity and scope

Third-party bundles, fonts and decorative images are excluded. No live profile data is included. Semantic document updates used an extraction subagent; measured token usage was unavailable.

The raw extraction has no missing or dangling endpoints. Graphify merges 73 same-endpoint relationships in its undirected visualization and retains 5 self-loops. See health.json and extraction.json for the uncollapsed evidence; the visualization is an overview rather than an exhaustive call graph.

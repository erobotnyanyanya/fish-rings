---
version: 1
slug: "claude-code-product-memory-tree-memory-html"
primary_target: "claude-code/product/memory-tree/memory.html"
related_targets: ["claude-code/product/memory-tree/memory-ui.js","claude-code/product/memory-tree/memory-map.js"]
---

# Memory browsing refinement

Mode: Operate / Read. Local extension of the established deep-blue DSH plugin, not a replacement visual world. Audience: Chinese-speaking nontechnical owner. Task: browse topics, select a memory, check exact source, inspect real changes. Scope: memory page plus embedded garden navigation. No model/QQ calls, invented graph edges, or changed storage/authorization semantics.

## Direction contract

THESIS: Keep the selected memory and its evidence in one place; remove the second sidebar that squeezed the canvas in the observed DSH panel.

OWN-WORLD: Preserve DESIGN.md's deep-blue surfaces, pale-blue focus, system Chinese text, thin separators and ring mark. Use task-focused controls rather than decorative dashboards.

STORY: Choose a topic or search, select a readable node, check the original. Change records belong beside the reader and always describe an actual saved version.

FIRST VIEWPORT: DSH owns the outer sidebar. Plugin navigation runs across the top. Wide layout pairs the radial topic map with a reader: activity calendar above, content/source or version list/line diff below. Topic filters fold above the map. Narrow screens stack the panes and offer a list alternative.

FORM: Local extension, no roll; seed: none (pinned). User: “主题还是深蓝色吧” and “以不会用电脑的人也能用的好为基本”. Signature interaction: node selection retains graph position, reveals source, and keeps changes in the same reader. Motion only follows expansion/selection; reduced-motion remains available.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

P0-21 approved scope includes shared CSS consistency across nine routes and the dark-edge transition into DSH. Merge those system deltas into DESIGN.md and its sidecar; keep unrelated rules and history. No new shipping raster assets. Raw screenshots stay private. Unrelated schema drift remains outside this task.

## P0-20 delivered deltas

Embedded garden navigation is horizontal; DSH owns the outer sidebar. At embedded widths above 1200 px, memory uses topic/canvas/reader columns; at 801–1200 px, topic and canvas remain above a full-width reader; at 800 px and below, the sections stack. First load at 600 px or less defaults to list. The tree keeps both scroll axes and zoom/pan when selecting a node. History is fetched on demand, three versions at a time, and its list scrolls separately from the comparison. Current viewport evidence: native DSH 1600×1000, default 1280×720, and 420×900, captured privately for P0-20. Existing DESIGN.md contains pre-P0-20 topology and old verification prose; its palette/tokens are preserved under the ordinary-extension rule. This scoped delta and P0-20 release doc describe the new surface without silently rewriting the incumbent system file.

## P0-21 preview contract

User: “letta的放射状动画ui+git+change+频率+内容详情这套ui我想要高度类似的 可以不1：1 但是功能要全有”; “边栏处…最起码有个软过度 或者像xingxi一样边缘深一点”; “letta的那套预览是精髓 一定要实现出来”. Reference is the supplied Letta screenshot, not an approved pixel comp. This is code-led; the existing dark-blue world remains.

Five required functions are a radial map with selection motion, actual local Git version identity, line changes, a dated activity calendar, and readable content/source preview. Publishing candidates remains an independent explicit action. Preview must not change memories or the viewport position. Calendar counts only currently readable changes actually loaded; partial coverage is named. Synthetic UI data uses real creation dates, never fabricated old activity.

At content widths above 900 px the map and reader sit beside each other; smaller widths stack them. Under 500 px the history list stacks over its detail. Relation view is the initial mode, with list and tree alternatives available at every size. All nine routes share navigation and form styles. The external DSH sidebar is unchanged; the plugin-owned edge matches its dark gray and fades toward the reading blue.

## P0-21 grouped map revision

User: “他的这些记忆种类的框也要做”. Topic rectangles carry readable titles; identity has its own labelled group. Click a topic label to filter, a node to read current content and original evidence. Only supplied readable shared-source edges connect nodes; membership alone creates no relationship. Node size encodes content length; the legend explains colors, size, edges and groups. Bounded independent layout settles briefly on entry or drag, stops at rest, and settles immediately with reduced motion. Zoom/pan and node selection retain the viewport. Overview hides dense node labels until hover, focus or selection. A selected memory scopes history; an explicit button restores all memory history. Each change offers line diff, folded unchanged ranges, complete historical content and navigation to current content. Global heatmap and date filter remain visibly distinct from file history. First viewport keeps graph controls and meaningful preview visible on a 1280×720 DSH window. Implementation is independent; privately inspected third-party scripts are not shipping assets.

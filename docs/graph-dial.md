# Graph Dial prototype

Use the existing per-graph ceilings (at most 200 points and 500 edges) and
keep traversal depth unchanged. Reserve a fresh bounded slice for sector
focus, replacing the general sample instead of growing the canvas indefinitely.
Keep initial detail fields out of the projection.

## Measurements

One local run with Node 24, in-memory SQLite and headless Chromium (Playwright
1.62.1, SwiftShader enabled), Sigma 3.0.3 and Graphology 0.26.0, 800 × 700.
Eight sectors, five rings, short subject titles and three directed links per
point (offsets 1, 17 and 39 modulo point count). Read id, title, category,
level and endpoint pairs with two limited selects. Size is raw ASCII JSON.
Render timings in ms use two animation frames after each change. Focus combines
a camera change to ratio 0.65 with fading other sectors. Selection recolors
incoming and outgoing links. Each pair lists labels on / off.

| Points / links | SQL ms | Bytes | First frame ms | Focus ms | Selection ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 80 / 240 | 0.18 | 10501 | 149 / 115 | 39 / 42 | 31 / 24 |
| 240 / 720 | 0.35 | 32741 | 141 / 139 | 55 / 59 | 29 / 31 |
| 480 / 1440 | 0.60 | 66341 | 172 / 179 | 70 / 64 | 44 / 46 |

Sigma supports directed arrows and an afterRender canvas for synchronized
rings and spokes. Use a separate stroke layer for dashed incoming paths
and text so color alone never carries direction. Labels are a readability
control, with little timing benefit in the larger samples. The middle sample
leaves headroom for the existing ceilings. These are single observations,
not production latency predictions. They exclude network, ORM, membership
joins, real identifier lengths and cold bundle loading. The attachment was
unavailable for a pixel comparison. Visual criteria here follow the written
reference for sectors, rings and cross-sector highlights.

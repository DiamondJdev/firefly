---
version: 1
slug: "dashboard-app-page-tsx"
primary_target: "dashboard/app/page.tsx"
related_targets: []
---

# Dashboard page

Scope: the single dashboard page. Mode: Operate. Audience: the owner, checking on their own cluster from a laptop or phone, often in the evening. Job: see what is wrong, then what each app and pod is using. Constraints: read only, tailnet only, layout approved in docs/superpowers/specs/2026-12-24-dashboard-design.md.

## Direction contract

- **THESIS:** The page opens with a sentence about the state of the cluster and the problems behind it. It refuses the row of big-number stat cards.
- **OWN-WORLD:** Inherited from the landing page: charcoal ground, filled surfaces, Geist, square controls, one chartreuse accent kept for focus and selection. Each app has one series color, shared by the charts and its row in the list; each node reading (CPU, memory, disk, temperature) has its own. Warning amber and coral mean trouble, always with an icon or words.
- **STORY:** The owner reads the state, opens a log if something crashed, checks which app is growing, then sees whether a Pi has room.
- **FIRST VIEWPORT:** Wordmark and data age on one line. Below it a 24px status sentence, then the problem rows full width with the log button at the right edge, then the two charts side by side.
- **FORM:** Status sentence over charts, app rows and node meters. seed: none (pinned). "approved, write the build plan and start building", given for the design holding the page sketch.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

Open decisions: none.

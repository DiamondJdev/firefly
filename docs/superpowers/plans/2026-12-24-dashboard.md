# Firefly Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One read-only page showing app, pod and node usage on Firefly, with problems, logs and up to seven days of history.

**Architecture:** VictoriaMetrics in the cluster scrapes the kubelets and node exporters. A Next.js app reads VictoriaMetrics for usage and the Kubernetes API for state, joins them in pure functions, and serves one page over Tailscale.

**Tech Stack:** Next.js 16.4.6, React 19, TypeScript, Tailwind 4, shadcn/ui, Recharts 3, Zod 4, VictoriaMetrics v1.159.0, NixOS.

**Spec:** `docs/superpowers/specs/2026-12-24-dashboard-design.md`

## Global Constraints

- Tailnet only: no Ingress or Service for the dashboard, which binds `127.0.0.1:3100` and is served on port 9443.
- Read only: no access to Secrets, no write verbs, no `nodes/proxy`.
- Memory limits: VictoriaMetrics 384Mi, dashboard 256Mi. History is kept for 30 days and scraped every 30 seconds.
- Missing data is `null` in the API and "unavailable" on the page, never zero.
- Authored copy has no em or en dashes.
- Nothing reaches `firefly-pi` without the owner's approval for that run. Commits wait for the owner's yes.

## Review Focus

- A pod too new to have metrics shows usage as unavailable (Task 1).
- During a rollout, pods from the old and new ReplicaSets count as one app (Task 1).
- A cluster with no apps of the owner's shows an explanation, not an empty table (Task 3).
- History for a deleted app goes into "Other apps" (Task 2).
- When a refresh fails, the last data stays up with its age (Task 3).

## Files

| Path | Responsibility |
|---|---|
| `dashboard/lib/types.ts`, `limits.ts`, `format.ts` | Shared types, thresholds, number formatting |
| `dashboard/lib/kube.ts` | Kubernetes API client and Zod schemas |
| `dashboard/lib/metrics.ts` | VictoriaMetrics client, queries and history grouping |
| `dashboard/lib/cluster.ts`, `problems.ts` | Pure functions that build the overview |
| `dashboard/lib/source.ts`, `sample.ts` | Pick live or sample data |
| `dashboard/app/api/*/route.ts` | The three routes |
| `dashboard/components/` | The page's parts, with shadcn/ui in `ui/` |
| `deploy/monitoring.yaml` | VictoriaMetrics and both service accounts |
| `deploy/dashboard.yaml` | Dashboard Deployment |
| `nix/node-metrics.nix`, `nix/dashboard-serve.nix` | Node exporter, Tailscale Serve |

---

### Task 1: Cluster model

**Files:** Create `dashboard/package.json`, `dashboard/lib/{types,limits,kube,cluster,problems}.ts`. Test: `dashboard/lib/{cluster,problems}.test.ts`.

**Interfaces:** Produces `parseQuantity(text: string): number`, `buildApps(state: KubeState, usage: Usage | null): AppRow[]`, `findProblems(state: KubeState, usage: Usage | null, now: number): Problem[]`, `buildOverview(state, usage, now): Overview`.

- [ ] Write failing tests: quantities (`256Mi` is 268435456, `100m` is 0.1); pods from two ReplicaSets join one app with nodes counted once; one unlimited container makes the app limit `null`; a pod without metrics has `cpu: null`; Succeeded pods are left out; an ownerless pod gets a row; `kube-system` is marked `system`.
- [ ] Write failing problem tests: each rule in the spec, the 24-hour, one-hour and one-minute cutoffs on both sides, one row per pod, and `logs.previous` true only when the container restarted after a crash.
- [ ] Run `npm test` in `dashboard/` and see them fail, then implement and see them pass.

### Task 2: Metrics, logs and routes

**Files:** Create `dashboard/lib/{metrics,source,sample}.ts`, `dashboard/app/api/{overview,history,logs}/route.ts`. Test: `dashboard/lib/metrics.test.ts`, `dashboard/lib/kube.test.ts`.

**Interfaces:** Consumes Task 1's types. Produces `readUsage(): Promise<Usage>`, `groupHistory(series, apps): History`, `parseRange(value): Range | null`, `parseLogTarget(params): LogTarget | null`, `readLogs(target): Promise<{ text: string; run: "current" | "previous" }>`.

- [ ] Write failing tests: only `1h`, `24h` and `7d` parse; log names with `/`, `..`, uppercase or a missing field are refused; pods match the longest app name; unmatched pods go to "Other apps"; a malformed metrics response throws.
- [ ] Implement, with a 5-second timeout on every upstream call. A failed metrics read gives `usage: null` and a 200; a failed Kubernetes read gives a 502 with a generic message, and the cause goes to the server log.
- [ ] Add sample data at the Kubernetes and metrics layer, so it goes through the same functions as live data. `FIREFLY_SOURCE=sample` selects it.

### Task 3: The page

**Files:** Create `dashboard/app/{layout,page}.tsx`, `dashboard/app/globals.css`, `dashboard/components/*`.

- [ ] Add shadcn/ui table, button, toggle group, skeleton and chart, themed with the landing page's tokens.
- [ ] Build the status line, problems, charts, apps, nodes and hard drive from the spec's sketch.
- [ ] Cover loading, empty, metrics down, Kubernetes down, stale data, long names and narrow screens.
- [ ] Look at the page in sample mode at desktop and phone widths, then run Impeccable's detector and finish review.

### Task 4: Deploy files

**Files:** Create `deploy/monitoring.yaml`, `deploy/dashboard.yaml`, `dashboard/Dockerfile`, `nix/node-metrics.nix`, `nix/dashboard-serve.nix`. Modify `nix/flake.nix`, `nix/k3s-server.nix`, `nix/k3s-agent.nix`. Test: `deploy/scripts.test.mjs`.

- [ ] Write a failing test that the dashboard manifest has no Service or Ingress, binds loopback, and that no role grants Secrets, `nodes/proxy` or a write verb.
- [ ] Write the manifests and Nix files.
- [ ] Try the manifests on a throwaway k3s container on the Mac: scrape targets up, permissions checked with `kubectl auth can-i`, dashboard reading live data.
- [ ] Evaluate all five Nix hosts in the `firefly-nix` container.

### Task 5: CI and docs

**Files:** Modify `.github/workflows/ci.yml`, `AGENTS.md`, `README.md`, `docs/architecture.md`, `docs/hosting-an-app.md`. Create `dashboard/README.md`.

- [ ] Add a `dashboard` CI job that runs the typecheck, tests and build.
- [ ] Update the docs that call the dashboard planned, and add the commands.

### Task 6: Rollout

Follow "Rollout" and "To check on the live cluster" in the spec. Each command needs the owner's approval.

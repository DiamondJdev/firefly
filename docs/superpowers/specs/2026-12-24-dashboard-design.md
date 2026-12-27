# Firefly dashboard design

Status: approved 2026-12-24. The app and deploy files are built. The rollout has not happened.

## Intent

The owner wants one page that shows what each app and pod on Firefly is using, and what is going wrong. It is developed and tested on the Mac, then runs on Firefly.

## Goals

- For each app: copies ready and wanted, number of nodes used, restarts, CPU, and memory against its limit.
- The same usage figures for each pod.
- Errors, with the log lines that explain them.
- CPU and memory history for the last hour, day or week.
- Room left on each node and on the hard drive.

## Non-goals

- Changing anything on the cluster. There are no restart, scale or deploy buttons.
- Public access, a login, alerts, or log search.
- More than one page.
- The planned TypeScript API. The dashboard's server code reads its sources directly until that API exists.

It would be a failure if the dashboard exposed logs publicly, or starved apps on `firefly-pi` of memory.

## Approaches

| Approach | Trade-off |
|---|---|
| A. Read the Kubernetes API directly | Smallest build, but no history |
| **B. Store metrics in VictoriaMetrics (owner's choice)** | Gives history, and adds a database to `firefly-pi` |
| C. Install Headlamp | Almost no code, but it is a general Kubernetes tool |

## The page

```text
Firefly     2/2 nodes ready · 9 pods running · 1 problem · updated 5s ago

Problems
  myapp     OOMKilled, exit 137, 12 min ago                    [Logs]

Usage       [1h] [24h] [7d]
  CPU by app (chart)              Memory by app (chart)

Apps        Copies  Nodes  Restarts  CPU   Memory
> landing   1/1     1      0         4m    84 / 256Mi  ▓▓▓░░░░
    landing-7d9f...  firefly-pi  0   4m    84 / 256Mi  ▓▓▓░░░░
> System (collapsed)

Nodes          Status  CPU    Memory  SD card  Temperature
  firefly-pi   ready   ▓▓░░   ▓▓▓░    ▓▓░░     52 C
Hard drive     ▓▓░░ used, free space
```

The figures are examples. An app is a Deployment, StatefulSet or DaemonSet, matched to its pods through owner references. A pod with no such owner gets its own row. Completed pods are left out, and so are failed pods that a controller replaces. Apps in `kube-system` and `monitoring` go in the System group, but their problems still appear at the top.

An app's memory limit is the sum of its pods' limits. If any container has no limit, the page says "no limit" and draws no bar. Restarts are the total for the current pods, so the count goes back to zero after a redeploy.

### What counts as a problem

- A container waiting in `CrashLoopBackOff`, `ImagePullBackOff`, `ErrImagePull`, `ErrImageNeverPull`, `InvalidImageName`, `CreateContainerConfigError`, `CreateContainerError` or `RunContainerError`
- A container whose last exit was non-zero, within the past 24 hours. It is critical if the container is still down
- A failed pod that has no controller to replace it. A Job's failed pod is only a warning, because the dashboard does not read Jobs and a later try may have worked
- A pod that has been unschedulable for more than a minute
- A Warning event from the past hour, except for completed pods. Kubernetes drops events after about an hour by default.
- A node that is not ready or reports disk, memory or PID pressure
- A node, its pods or the hard drive that stops reporting while VictoriaMetrics is up
- Memory at 90% of a pod's limit, the hard drive or an SD card at 85% full, or a Pi at 80 C

The thresholds are constants in one file. Problems about the same pod are grouped into one row.

The Logs button loads the last 50 lines from that container, taken from the previous run if it crashed. Logs are fetched only on request.

## Architecture

```text
kubelet on each Pi (pod CPU, memory) ───┐
node exporter on each Pi (node, disk) ──┴─> VictoriaMetrics ──┐
                                                              ├─> dashboard ─> Tailscale Serve ─> browser
Kubernetes API (pods, limits, events, logs) ──────────────────┘
```

### Metrics: `deploy/monitoring.yaml` and `nix/node-metrics.nix`

VictoriaMetrics runs as a single pod in a new `monitoring` namespace, pinned to `firefly-pi`. It scrapes every 30 seconds and keeps 30 days on a hard drive volume. Its memory limit is 384Mi. Zot is capped at 384M, so this leaves roughly 256Mi of the 1GB that `docs/architecture.md` sets aside for Zot, VictoriaMetrics and VictoriaLogs. It has a ClusterIP Service and no Ingress. Other pods can read the metrics, which is acceptable while every app is the owner's.

Pod usage comes from the kubelet's `/metrics/cadvisor`. Only the CPU and memory series the page uses are kept.

Node usage comes from the Prometheus node exporter, enabled as a NixOS service on every k3s node. The firewall already keeps its port off the LAN.

kube-state-metrics is left out because the Kubernetes API already gives current copies, limits and restarts. Add it if restart history across redeploys becomes useful.

### App: `dashboard/`

This is a separate Next.js project using TypeScript, npm, Tailwind, shadcn/ui and its Recharts-based charts. It uses the same Next.js version as `frontend/`. The browser refreshes current data every 5 seconds and charts every 30 seconds. VictoriaMetrics figures can be up to 30 seconds old.

| Route | Returns |
|---|---|
| `GET /api/overview` | Apps, pods, nodes, drive and problems |
| `GET /api/history?range=1h\|24h\|7d` | CPU and memory series by app |
| `GET /api/logs?namespace=&pod=&container=` | The last 50 lines as plain text |

The browser never sends a metrics query or a Kubernetes path. The server accepts only the listed ranges and valid Kubernetes names, and checks upstream responses with Zod. Log text is rendered as text, never as HTML.

If VictoriaMetrics is down, the page still shows apps and problems, with usage marked unavailable. If the Kubernetes API is down, it says so and keeps the last data on screen with its age. Missing data is never shown as zero.

### Access and permissions

The dashboard follows the BT pattern from `docs/hosting-an-app.md`: host networking, bound to `127.0.0.1:3100`, with no Service or Ingress. A new `nix/dashboard-serve.nix` makes it available at `https://firefly-pi.tail868a2f.ts.net:9443`. Anyone on the tailnet can open it, and logs can contain secrets.

It runs in the `default` namespace because `ship.sh` checks the rollout there. It is pinned to `firefly-pi`, uses the `Recreate` strategy because two copies cannot share the port, and has a 256Mi memory limit.

There are two service accounts:

- `dashboard` can read pods, pod logs, nodes, events and workloads. It cannot read Secrets or write anything.
- `victoria-metrics` can list nodes and read node metrics.

Neither gets `nodes/proxy`, which would allow running commands in pods.

## Testing

1. Unit tests, written first, cover grouping pods into apps, limits, problem rules, query parsing and input checks.
2. On the Mac, `npm run dev:sample` shows a made-up cluster containing healthy, crashing and unlimited apps.
3. The Mac then connects to live data with a short-lived token for the `dashboard` account and an SSH tunnel to VictoriaMetrics. The token goes in an ignored `.env.local`.
4. CI runs the typecheck, tests and build for `dashboard/`.

## Rollout

Each step needs the owner's approval when it runs.

1. Run `nix/deploy.sh` for `firefly-pi`, then `firefly-pi-2`, to add the node exporter. The first run also adds the Tailscale address.
2. Apply `deploy/monitoring.yaml` and confirm that every scrape target is up.
3. Test from the Mac against live data. `deploy/monitoring.yaml` includes the dashboard's service account.
4. Run `deploy/ship.sh dashboard dashboard deploy/dashboard.yaml`.
5. Open the tailnet address, and confirm that port 3100 cannot be reached from another device.

To undo it, delete the two manifests and remove the Nix imports. Deleting the VictoriaMetrics volume also deletes its history.

## To check on the live cluster

- VictoriaMetrics starts on the Pi 5's 16K-page kernel.
- The kubelet's certificate verifies against the cluster CA. If it doesn't, stop and choose a fix before sending tokens without verification.
- A pod on `firefly-pi` can reach the kubelet and node exporter on `firefly-pi-2`.
- Ports 3100, 9100 and 9443 are free.

## Left to the builder

Chart colors, spacing, component choice and file layout inside `dashboard/`. Image versions are pinned in the implementation plan. `AGENTS.md`, `README.md`, `docs/architecture.md` and `docs/hosting-an-app.md` are updated with the build.

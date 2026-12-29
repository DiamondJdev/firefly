# AGENTS.md

Phoenix Firefly is a self-hosted platform-as-a-service: push a Dockerfile, get a live HTTPS app at `<app>.diamondjdev.me`. The target is a k3s cluster of five Raspberry Pi 5s, defined in one NixOS flake, with a Rust operator and a TypeScript API, dashboard and CLI. v1 hosts only the owner's projects; invited users wait for the v1.5 hardening gate.

The project is in its design phase. What runs today:

- Pi #1 (`firefly-pi`) running NixOS, the k3s server, Tailscale, and a Cloudflare Tunnel that sends every `*.diamondjdev.me` request to Traefik.
- Pi #2 (`firefly-pi-2`) joined as a stateless k3s agent over Tailscale. Pis #3 to #5 have configurations but are not joined yet.
- The landing page (`frontend/`), shipped to that Pi as an arm64 image.
- A USB hard drive on `firefly-pi`, mounted at `/mnt/hdd`, that holds every k3s volume. It has no backups.
- A Zot image registry on `firefly-pi`, tailnet only, with no auth. `ship.sh` pushes to it.
- The read-only dashboard (`dashboard/`) and the metrics it reads (`deploy/monitoring.yaml`), tailnet only, on `firefly-pi`. `firefly-pi-2` still needs a Nix deploy before it reports its own load.

Everything else in the README and `docs/architecture.md` (operator, waker, builder, previews, API, CLI, and dashboard controls) is planned, not built.

## Documentation map

Read the doc for the area you touch before changing it. When two docs conflict, the higher row wins.

| Doc | What it covers | Trust |
|---|---|---|
| `README.md`, section "Single-Pi workflow" | Secrets, Wi-Fi image, deploys, tunnel, public URLs, test commands | Current. The source of truth for what runs. |
| `docs/architecture.md` | Target design, hardware roles, build pipeline, decision log, open questions | Target. Wins over every doc below. |
| Rest of `README.md` | Public pitch of the target design | Target |
| `docs/ROADMAP.md` | Phase checklist. Tick or add items in the same change as the work. Keep the `bt-project` comment on line 1. | Current for what is done and what is next |
| `PRODUCT.md`, `.impeccable/surfaces/` | Product facts and the design direction for UI work | Current |
| `docs/superpowers/specs/*.md` | Approved designs behind the plans | History and intent |
| `docs/superpowers/plans/*.md` | Step-by-step implementation plans | History and intent. A plan is not proof the work landed; check the code. |
| `docs/feedback.md`, `docs/feedback-resolutions.md` | November 2026 review and its ranked fix list | Snapshot and plan. Check the code for what landed. |
| `dashboard/README.md` | Dashboard commands, live data on the Mac, rollout | Current for `dashboard/` |
| `docs/hosting-an-app.md` | How to host a project with `dj deploy`, which Pi each app goes on, and `ship.sh` for hand-written manifests | Current. Read it before hosting another project. |
| `frontend/README.md`, `frontend/DESIGN-AUDIT.md` | Landing page commands and design rules | Current for `frontend/` |

Naming: the CLI is `firefly`, with a `pf` alias.

## Where things live

| Path | What | Commands (run from that directory) |
|---|---|---|
| `nix/flake.nix` | Flake. `firefly-pi` is the live server (with tunnel), `firefly-pi-2` to `-5` are agents, and `firefly-pi-image` is the flashable bootstrap image (`firefly-new`, no k3s or tunnel). `image-tools` is the test toolbox. | |
| `nix/pi.nix` | Shared node config: Wi-Fi via sops, SSH, Avahi, Tailscale, firewall | |
| `nix/k3s-server.nix`, `nix/k3s-agent.nix`, `nix/k3s-tailscale.nix` | k3s roles, with cluster traffic over Tailscale | |
| `nix/tunnel.nix` | `cloudflared` wildcard tunnel, live Pi only | |
| `nix/hdd.nix` | Hard drive mount and k3s volume path, live Pi only. k3s won't start without the drive. `hdd-rescan` brings up a drive that was still spinning up when the kernel probed it. | |
| `nix/zot.nix` | Zot registry, live Pi only: a systemd service on `127.0.0.1:5000` with blobs in `/mnt/hdd/zot`, Tailscale Serve on 5443, and k3s's `registries.yaml` mirror to loopback | |
| `nix/bt-serve.nix` | Tailscale Serve for BT (bt-assistant), live Pi only: tailnet HTTPS on 8443 to the pod's `127.0.0.1:8080`. BT has no Ingress. | |
| `nix/dashboard-serve.nix` | Tailscale Serve for the dashboard, live Pi only: tailnet HTTPS on 9443 to the pod's `127.0.0.1:3100`. No Ingress. | |
| `nix/node-metrics.nix` | Prometheus node exporter on every k3s node, port 9100, trusted interfaces only | |
| `nix/.sops.yaml`, `nix/secrets.yaml`, `nix/tunnel-credentials.json`, `nix/k3s-agent-token.json` | sops recipients and encrypted secrets | |
| `nix/deploy.sh [host]` | Copies tracked `nix/` files to a Pi (default `firefly-pi`) and runs `nixos-rebuild switch` for that host | |
| `nix/build-image.sh`, `nix/prepare-image.py` | Build the private reusable Wi-Fi SD image into `.private/` | |
| `nix/tests/` | Python unittest (runs in the `firefly-nix` builder container) and Node script tests | See README "Reusable Wi-Fi image" |
| `deploy/ship.sh`, `deploy/landing.yaml` | Build an arm64 image, push it to `firefly-pi.tail868a2f.ts.net:5443`, apply the manifest | `node --test deploy/scripts.test.mjs nix/tests/build-image.test.mjs` (repo root) |
| `deploy/monitoring.yaml`, `deploy/dashboard.yaml` | VictoriaMetrics with both read-only accounts, and the dashboard's Deployment | Tested by the `deploy/` command above |
| `dashboard/` | Next.js 16 and shadcn/ui dashboard, one page, npm | `npm run dev:sample`, `npm run typecheck`, `npm test`, `npm run build` |
| `frontend/app/` | Next.js 16 landing page, one route (`page.tsx`), npm | `npm run typecheck`, `npm test`, `npm run build` |
| `.github/workflows/ci.yml` | CI on PRs and `main`: frontend and dashboard typecheck, build and tests; deploy and Nix script tests | |
| `CLI/` | Empty placeholder for the `firefly` CLI | |

The planned `operator/`, `waker/`, `builder/`, `api/` and `templates/` directories do not exist yet.

Test notes:

- `frontend/scripts/page.test.mjs` fetches a running server at `http://127.0.0.1:3000` (override with `TEST_URL`). Start `npm run dev` or `npm start` first.
- Run Nix evaluation and image tests inside the `firefly-nix` builder container, as the README shows. The Mac host has no Linux Nix.

## What not to do

Live infrastructure:

- Ask first before running anything that reaches `firefly-pi` or Cloudflare: `nix/deploy.sh`, `deploy/ship.sh`, `ssh firefly-pi`, `cloudflared tunnel ...`, `sops updatekeys`. Approval covers one run.
- `dj deploy` is the exception. Being asked to host a project covers `dj deploy doctor`, `up`, `status`, `logs` and `rollback` for that project. Ask before `dj deploy down --delete-data` and `--adopt`.
- Never flash `firefly-pi` or an agent config. Only `bash nix/build-image.sh` makes a flashable image, from `firefly-pi-image`. Flash it with `zstd -dc | sudo dd` as the README shows; Raspberry Pi Imager wrote a blank card from it. A fresh card can't decrypt the tunnel secret, and sops-nix then installs no secrets, Wi-Fi included.
- The Pi's kubeconfig is root-only. Use `sudo k3s kubectl` there.
- Deploy `firefly-pi` to one Pi only. A second Pi on the same tunnel takes a share of public traffic on a separate cluster.
- Before deploying to a reflashed card, rewrap its secret files for its new host key. README covers `firefly-pi` ("Before the first deploy to a reflashed card") and agents ("Adding an agent Pi").
- Log in to Tailscale before deploying a node. k3s will not start without a Tailscale address.
- For SD-card recovery on macOS, verify the disk number and keep the Linux partition unmounted. Use the buffered `/dev/diskNs2` with `e2fsck`; `/dev/rdiskNs2` produced `Error writing file system info: Invalid argument` during Pi #2's repair. Get approval for repairs and the backup decision, then verify with `e2fsck -fn` before booting.

Secrets:

- Never read, print, or `git add -f` anything in `.private/`, `*.agekey`, `*.img`, `*.img.zst`, or `.env`.
- Put no new secrets in `nix/secrets.yaml`. Every holder of the reusable image can decrypt it. New secrets get their own file and a `creation_rules` entry without the `wifi-image` recipient.
- Never commit plaintext credentials or decrypted sops output. Edit secrets with `sops`, as the README shows.

Nix:

- Keep `nix/flake.lock`'s `nixos-raspberrypi/nixpkgs` pin. Other inputs must `follows` it, or the binary cache misses and the Pi kernel compiles locally.
- `git add` new Nix files before deploying. `deploy.sh` copies tracked files only.

Apps and URLs:

- Keep public hostnames one label deep (`app.diamondjdev.me`, `app-pr-3.diamondjdev.me`). The free certificate does not cover `a.b.diamondjdev.me`.
- Ship arm64 images only. `ship.sh` refuses anything else.
- Keep the dashboard on the tailnet: no Service or Ingress, and never grant its account Secrets, `nodes/proxy` or a write verb. It has no login and shows logs.
- Keep the registry off the LAN and the tunnel: no Ingress, and 5000 and 5443 stay out of `allowedTCPPorts`. It has no auth until Batch 6.

Code:

- Keep the authored frontend and dashboard free of em and en dashes; `page.test.mjs` fails on them in `frontend/`.
- Don't treat architecture.md features as existing. Check the tree first.

## Keeping this file current

Update AGENTS.md (and CLAUDE.md for Claude-only rules) in the same change as the work that makes it wrong. Don't wait to be asked. Update it when you:

- add, move, rename or delete a top-level directory, script, config file or doc listed above
- change a build, test, lint or deploy command, or a package manager
- build something the intro calls planned, or fix a gap listed under "Test notes"
- learn a new "don't" the hard way: a failed deploy, a broken secret, a reverted change
- find a line here that no longer matches the code

Keep entries short and link to the doc that holds the detail. Delete lines that stop being true; don't mark them stale. Before finishing a task, reread the sections your change touches and confirm every path and command still exists. Mention the AGENTS.md edit in your summary to the user.

# Zot registry on firefly-pi: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `deploy/ship.sh` pushes images to a Zot registry on `firefly-pi` instead of piping `docker save` over SSH, so a code-only ship sends only the layers that changed.

**Architecture:** Zot runs as a NixOS systemd service on `firefly-pi`, not as a k3s pod. It listens on `127.0.0.1:5000` and stores blobs on HDD 1 (`/mnt/hdd/zot`). Tailscale Serve exposes it on `https://firefly-pi.tail868a2f.ts.net:5443`, which gives the Mac a real certificate. On `firefly-pi`, k3s's `registries.yaml` sends pulls for that name straight to `http://127.0.0.1:5000`.

**Tech Stack:** NixOS module (`fetchurl` of Zot's static release binary), systemd, Tailscale Serve, k3s containerd mirrors, bash, Node test runner, Python unittest.

**Spec:** the task brief from the bt-assistant session (2026-12-11), summarized in "Decisions" below.

## Decisions

- **systemd unit, not a pod.** The unit doesn't need its own image in a registry, so it never depends on itself. It also starts before k3s and needs no k3s volume. It follows the host-service pattern of `nix/tunnel.nix` and `nix/bt-serve.nix`. Zot isn't in the pinned nixpkgs, so the module fetches the pinned release binary: `zot-linux-arm64-minimal` v2.1.24, about 88 MB, `sha256-bMHEmPBHOM42R3p2bMEMbOuR9kOpS4rXLlcjcG0pYto=` (GitHub's digest `6cc1c498…62da`). Minimal has no UI, search or sync. Garbage collection is in the core build.
- **Found on hardware:** the release binary isn't static. It asks for `/lib/ld-linux-aarch64.so.1`, so the module runs `autoPatchelfHook` over it. `fetchurl` uses a flat hash to match GitHub's digest, because `executable = true` would hash the NAR instead. `ReadWritePaths` takes `-/mnt/hdd/zot`, because systemd refuses to set up the namespace while that directory is missing.
- **Storage:** `/mnt/hdd/zot`, created in `preStart`. A tmpfiles rule could run before the slow drive mounts and write to the SD card. The unit has `RequiresMountsFor=/mnt/hdd`, like k3s.
- **GC:** `gc = true`, `gcDelay = "1h"`, `gcInterval = "24h"`. GC removes unreferenced blobs. It does not delete old tags, and each ship adds one. Tag retention is left out for now and listed as a limit.
- **Memory:** `MemoryMax=384M`. Architecture budgets 1 GB for Zot, VictoriaMetrics and VictoriaLogs together.
- **Order:** k3s `wants` and `after` `zot.service`, never `requires`, so a Zot crash doesn't take the cluster down.
- **Mirror:** `/etc/rancher/k3s/registries.yaml` exists on `firefly-pi` only, because `127.0.0.1:5000` means nothing on an agent. Agents pull from the Serve URL directly (untested in this plan). k3s reads the file only at start, so `restartTriggers` on it restart k3s when it changes. Pods keep running across a k3s restart.
- **Auth:** tailnet only. Port 5443 stays out of `allowedTCPPorts`. Batch 6 (D3) adds registry auth before any outside user.
- **Manifests:** `imagePullPolicy: IfNotPresent`. `landing` keeps `nodeSelector: role: control` until a pull from `firefly-pi-2` is tested.

## Global Constraints

- arm64 images only. `ship.sh` still refuses anything else.
- Registry name, verbatim: `firefly-pi.tail868a2f.ts.net:5443`. Image names: `<registry>/firefly/<name>:<tag>`.
- Ask the owner before each command that reaches `firefly-pi`. One approval covers one run.
- `git add` new Nix files before `nix/deploy.sh`.
- Keep the `nixos-raspberrypi/nixpkgs` pin. Add no flake inputs.

## Review Focus

1. Docker Desktop's daemon can't resolve or reach the tailnet name. Push fails with a DNS or TLS error. Check this first, before building anything else (Task 4, step 1).
2. Zot rejects a config key in the minimal build. The unit crash-loops. `zot verify /etc/zot/config.json` on the Pi is the check (Task 4).
3. HDD missing at boot. Zot must stay down rather than write to the SD card. Covered by the `RequiresMountsFor` assertion (Task 1).
4. A push fails halfway. `ship.sh` must not apply the manifest. Covered by `ship stops if push fails` (Task 2).
5. bt-assistant's `deploy/firefly.yaml` still says `imagePullPolicy: Never`. The next BT ship then fails with `ErrImageNeverPull`. Fixing that is outside this repo; the PR names it as a blocking follow-up.

---

### Task 1: Zot service, Tailscale Serve and the k3s mirror

**Files:**
- Create: `nix/zot.nix`
- Modify: `nix/flake.nix` (add `./zot.nix` to `firefly-pi`)
- Test: `nix/tests/test_config.py` (`ClusterHostTests`)

**Interfaces:**
- Produces: systemd units `zot` and `zot-tailscale-serve`, file `/etc/zot/config.json`, file `/etc/rancher/k3s/registries.yaml`.

- [ ] **Step 1: Write the failing tests.** Add these fields to the `ClusterHostTests` eval: `zotExec` (`serviceConfig.ExecStart or null`), `zotMounts`, `zotConfig` (`environment.etc."zot/config.json".text or null`), `zotServe`, `zotServeStop`, `registries` (`environment.etc."rancher/k3s/registries.yaml".text or null`), `k3sWants`, `k3sAfter`, `k3sRequires`. Then add the tests:
  - `test_registry_runs_on_the_control_plane_only`: `zotExec` contains `serve /etc/zot/config.json`; config JSON has `http == {"address": "127.0.0.1", "port": "5000"}`, `storage.rootDirectory == "/mnt/hdd/zot"`, `storage.gc is True`; `/mnt/hdd` in `zotMounts`; every agent has `zotExec is None` and `registries is None`.
  - `test_registry_is_served_on_the_tailnet_only`: `zotServe` contains `serve --bg --https=5443 http://127.0.0.1:5000`; `zotServeStop` contains `serve --https=5443 off`; 5443 and 5000 not in `tcp`.
  - `test_k3s_pulls_the_registry_over_loopback`: `registries` contains `firefly-pi.tail868a2f.ts.net:5443` and `http://127.0.0.1:5000`; `zot.service` in `k3sWants` and `k3sAfter`, not in `k3sRequires`.
- [ ] **Step 2: Run them and watch them fail** (Nix test command below). Expected: the three new tests FAIL, because `zotExec` is None.
- [ ] **Step 3: Write `nix/zot.nix`.** Use the values in "Decisions". User and group `zot`. The config is `builtins.toJSON` of `{ distSpecVersion = "1.1.1"; storage = {...}; http = {...}; log.level = "info"; }`. `preStart` runs as root (`+` prefix) with `install -d -o zot -g zot -m 0750 /mnt/hdd/zot`. Sandbox it with `ProtectSystem=strict`, `ReadWritePaths=/mnt/hdd/zot` and `NoNewPrivileges`. The Serve unit copies `bt-serve.nix` with port 5443 and `after` `zot.service`.
- [ ] **Step 4: Run the Nix tests.** Expected: all PASS.
- [ ] **Step 5: Commit** `feat: run a Zot registry on firefly-pi`.

### Task 2: ship.sh pushes to the registry

**Files:**
- Modify: `deploy/ship.sh`, `deploy/landing.yaml`
- Test: `deploy/scripts.test.mjs`

**Interfaces:**
- Consumes: registry name `firefly-pi.tail868a2f.ts.net:5443` (Task 1).
- Produces: `ship.sh` runs `docker push <registry>/firefly/<name>:<tag>` and no longer imports over SSH.

- [ ] **Step 1: Update the failing tests.**
  - The fake `docker` exits `$PUSH_STATUS` on `push`.
  - Rename `ship builds arm64, imports…` to `ship builds arm64, pushes…`. Assert `docker push firefly-pi.tail868a2f.ts.net:5443/firefly/landing:abc1234`, `image: firefly-pi.tail868a2f.ts.net:5443/firefly/landing:abc1234`, and no `images import`.
  - Change the dirty-tag test to `PUSH_STATUS: "1"`. Assert no `kubectl apply`.
  - In the manifest test, assert `imagePullPolicy: IfNotPresent`.
  - Update the other image-name regexes to the registry prefix.
- [ ] **Step 2: Run** `node --test deploy/scripts.test.mjs`. Expected: the ship tests FAIL.
- [ ] **Step 3: Change `ship.sh`.** Add `registry=firefly-pi.tail868a2f.ts.net:5443` and `image="$registry/firefly/$name:$tag"`. Replace the `docker save | ssh … import` line with `docker push "$image"`. In `landing.yaml`, change the pull policy to `IfNotPresent` and the comment above `nodeSelector` to explain why it stays.
- [ ] **Step 4: Run** `node --test deploy/scripts.test.mjs nix/tests/build-image.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: ship images through the Zot registry`.

### Task 3: Docs

**Files:** `AGENTS.md`, `README.md` (Single-Pi workflow), `docs/hosting-an-app.md`, `docs/architecture.md` (only if a line is now wrong), `docs/feedback-resolutions.md` (Batch 5 item 2: "Zot registry on `firefly-pi`"; Batch 6 D3 stays).

- [ ] Rewrite the "no registry" text everywhere: the Pi table, the template's `imagePullPolicy`, the GC limit, and the AGENTS.md lines "no registry yet", the `ship.sh` row and the intro's list of planned work. Add a `nix/zot.nix` row. Note the limits: tailnet-only until Batch 6, old tags pile up, `firefly-pi-2` pulls are untested. Run the humanizer on the prose.
- [ ] Commit `docs: describe the Zot registry and push-based ships`.

### Task 4: Deploy and verify on hardware (each run approved by the owner)

1. Docker reach check: `docker pull firefly-pi.tail868a2f.ts.net:8443/probe:x` against BT's existing Serve port. It should fail with an HTTP 404 or "not found", not a DNS or TLS error.
2. `git add` everything, then `nix/deploy.sh firefly-pi`.
3. On the Pi: `systemctl status zot zot-tailscale-serve k3s`, `zot verify /etc/zot/config.json` (binary path from `systemctl cat zot`), `curl -s 127.0.0.1:5000/v2/`. This confirms the binary runs on 16K pages.
4. From the Mac: `curl -sI https://firefly-pi.tail868a2f.ts.net:5443/v2/` returns 200.
5. `deploy/ship.sh landing frontend deploy/landing.yaml`. The rollout succeeds, and `kubectl get pod -o jsonpath` shows the registry image.
6. Push the same image again. Every layer reports `Layer already exists`.
7. Reboot `firefly-pi`. After it comes back, Zot is active, `/v2/` answers, and deleting the landing pod brings it back with a pull through the mirror.

### Task 5: PR

- [ ] Push `feat/zot-registry` with `-u`. Open the PR. Its test plan separates what ran on hardware from what didn't (the `firefly-pi-2` pull and bt-assistant's manifest).

## Test commands

Nix tests run in the builder. The worktree isn't mounted, so tar it in:

```bash
tar -C /Users/diamondjdev/Documents/firefly-zot -c nix | docker exec -i firefly-nix sh -c 'rm -rf /tmp/fz && mkdir -p /tmp/fz && tar -C /tmp/fz -x && cd /tmp/fz && git init -q && git add -A && tools=$(nix build --no-link --print-out-paths ./nix#image-tools) && export PATH="$tools/bin:$PATH" && PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s nix/tests'
```

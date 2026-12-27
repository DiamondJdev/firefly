# Phoenix Firefly

> **Push a Dockerfile, get a live HTTPS app.** A self-hosted platform-as-a-service running on a stack of Raspberry Pis in my home.

![status](https://img.shields.io/badge/status-design%20phase-orange) ![k3s](https://img.shields.io/badge/orchestration-k3s-326CE5) ![Rust](https://img.shields.io/badge/operator-Rust%20%2B%20kube--rs-B7410E) ![TypeScript](https://img.shields.io/badge/API%20%26%20dashboard-TypeScript-3178C6)
![NixOS](https://img.shields.io/badge/nodes-NixOS%20flake-5277C3) ![Cloudflare](https://img.shields.io/badge/ingress-Cloudflare%20Tunnel-F38020)

Phoenix Firefly hosts small web projects cheaply and quickly, like Heroku or Vercel, but on hardware I own. Today it's just for my personal projects. Invited users can come later, once the isolation work is done.

---

## Single-Pi workflow

The current Pi uses NixOS, k3s and Tailscale. The platform described in the remaining sections is the target architecture.

### Wi-Fi secret

`nix/secrets.yaml` contains only the Wi-Fi credential. It is encrypted for the admin age key, the existing Pi's SSH host key, and a dedicated reusable-image identity. Back up `~/.config/sops/age/keys.txt` and `.private/wifi-image.agekey` in your password manager; never commit either private key. Edit the credential with:

```bash
cd nix
SOPS_AGE_KEY_FILE="$HOME/.config/sops/age/keys.txt" sops secrets.yaml
```

Keep the `wireless_env` value in the form `psk_home=<password>`. The Pi decrypts it to `/run/secrets/wireless_env`, readable only by `wpa_supplicant`. Nix only stores ciphertext. Future application secrets must use separate files and recipients: every holder of the reusable image can decrypt this Wi-Fi file.

Run `nix/deploy.sh` from the Mac to copy tracked Nix files and switch the Pi. Stage new Nix files first. The rebuild runs as a systemd service, and the script reconnects after Wi-Fi interruptions to read its exit status. It waits up to 30 minutes and prints the unit name if it times out; the rebuild can still be running.

The original live-Pi secret migration used Ethernet; new cards can use the reusable image below. Each deploy extracts tracked files into a clean directory and moves the previous remote directory to `~/nix.previous-firefly-switch-*`. This keeps stale files such as `wifi.nix` out of new flake snapshots without deleting unknown files. After verifying Wi-Fi, retire those remote backups, old Nix generations, the old SD image and the old `firefly-nix` container. Those older copies still contain the plaintext credential; the script does not delete them. Recreate the builder before building another image if the old container is removed.

### Reusable Wi-Fi image

With Docker Desktop and the existing arm64 `firefly-nix` builder running, build the private flashable image from the repository root:

```bash
bash nix/build-image.sh
```

The command builds the credential-free NixOS image using the locked inputs, then adds only the dedicated Wi-Fi identity to `/var/lib/firefly/wifi.agekey` in a private copy. The identity is root-owned with mode `0600`, in a `0700` directory. Preparation checks that this identity alone decrypts a Wi-Fi-only document, verifies the injected key and filesystem, and refuses tracked paths or an existing output.

Flash `.private/firefly-wifi.img.zst` from the Mac, replacing `diskN` with the card from `diskutil list external physical`:

```bash
diskutil unmountDisk /dev/diskN
zstd -dc .private/firefly-wifi.img.zst | sudo dd of=/dev/rdiskN bs=4m
```

Raspberry Pi Imager's **Use custom** option wrote a blank card from this file, and the Pi then fell back to USB boot. Check that `diskutil list` shows a `FIRMWARE` partition before booting. The same unchanged image can be flashed onto compatible Pi 5 cards. On first boot, sops-nix uses the installed identity to decrypt Wi-Fi without Ethernet. Each Pi generates its own SSH host keys; no SSH host identity, Tailscale login or k3s state is copied into the image.

The private image contains everything needed to recover the Wi-Fi password. Do not publish it or upload it as a CI artifact. `.private/`, `*.agekey`, `*.img` and `*.img.zst` are ignored by Git; never force-add them. The ordinary Nix build output has no bootstrap private key and is not sufficient for cable-free Wi-Fi setup. Do not use the older `nix/nixos-image-rpi5-kernel.img.zst` left from the initial plaintext configuration.

The existing Pi keeps its SSH-key decryption path. If it has no bootstrap identity, sops-nix generates a local identity before installing secrets, without replacing a key already installed from the reusable image. That generated key does not need to be authorized while the Pi's host-key recipient remains valid.

For a rebuild, move the previous private image to another private filename first; the build does not overwrite it. Wi-Fi password or recipient changes require a newly built image for future cards. Already flashed cards require a configuration deployment or reprovisioning; an old image does not update itself.

#### Recovering or replacing the image identity

The local identity has already been created for this checkout. Restore it from your password manager if it is missing. To intentionally create a replacement:

```bash
umask 077
mkdir -p .private
chmod 700 .private
age-keygen -o .private/wifi-image.agekey
age-keygen -y .private/wifi-image.agekey
```

The last command prints only the public recipient. Replace `&wifi-image` in `nix/.sops.yaml` with that recipient, preserving the admin and existing-Pi recipients, then rewrap the ciphertext with the admin key:

```bash
SOPS_AGE_KEY_FILE="$HOME/.config/sops/age/keys.txt" \
  sops --config nix/.sops.yaml updatekeys --yes nix/secrets.yaml
bash nix/build-image.sh
```

`age-keygen` refuses to overwrite an existing identity. Back up a replacement before using its image. If an image is exposed, rotate the Wi-Fi password as well as the image identity, then rebuild and reprovision affected cards. Removing a recipient cannot revoke access to an old image and its archived ciphertext.

This workflow handles Wi-Fi bootstrap only. A freshly flashed Pi is named `firefly-new` and does not run k3s. Boot one new card at a time so `firefly-new.local` identifies it. Tailscale still needs its own login. Fresh-card radio/boot behavior requires hardware validation; filesystem and decryption tests do not prove it.

Run the host regressions with `node --test deploy/scripts.test.mjs nix/tests/build-image.test.mjs`. Run the Linux filesystem and activation tests in the builder:

```bash
docker exec firefly-nix sh -c '
  tools=$(nix build --no-link --print-out-paths ./nix#image-tools) &&
  export PATH="$tools/bin:$PATH" &&
  PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s nix/tests -v
'
```

### Hard drive

`firefly-pi` has one USB hard drive, labelled `firefly-hdd` and mounted at `/mnt/hdd` by `nix/hdd.nix`. Every k3s local-path volume lives under `/mnt/hdd/k3s-storage`, and the node carries the `storage=hdd` label. Nothing on the drive is backed up. On a cold boot the drive can still be spinning up when the kernel probes it, and the kernel then sees it as empty. The `hdd-rescan` unit rescans it until its label appears, for up to five minutes. If it never does, `/mnt/hdd` stays unmounted and k3s stays down.

k3s won't start without the drive, so volume data never falls back to the SD card. The Pi still boots and answers SSH. After plugging the drive back in, start k3s:

```bash
ssh firefly-pi sudo systemctl start k3s
```

To set up a replacement drive, confirm the device with `lsblk` first, because formatting erases it. Then format the whole disk:

```bash
ssh firefly-pi lsblk -o NAME,SIZE,MODEL,SERIAL,LABEL,MOUNTPOINTS
ssh firefly-pi sudo mkfs.ext4 -F -L firefly-hdd /dev/sdX
```

The volume provisioner keeps the path it loaded at start. After changing `--default-local-storage-path`, restart it, or new volumes still land on the SD card:

```bash
ssh firefly-pi sudo k3s kubectl -n kube-system rollout restart deploy/local-path-provisioner
```

A drive powered over USB alone needs the Pi's 5A supply. `/proc/device-tree/chosen/power/max_current` reads `5000` on one.

After rebuilding the server, check that `kubectl get node firefly-pi --show-labels` lists `storage=hdd`, and add it with `kubectl label node` if it's missing.

### Landing image

With Docker Desktop running, the Mac on the tailnet, and SSH access to `firefly-pi` (its Tailscale name):

```bash
deploy/ship.sh landing frontend deploy/landing.yaml
```

The script builds an arm64 image, pushes it to the registry on `firefly-pi`, applies the manifest and waits for rollout. The tag is the short commit of the build directory's own Git repository, so apps from other repositories work too. Dirty builds get a timestamp suffix, and a build directory outside Git gets a `build-<timestamp>` tag. Shipping a clean, unchanged commit again leaves the running pod alone. The landing page is public at `https://landing.diamondjdev.me`. The reusable Wi-Fi image is built from `firefly-pi-image`, which leaves the tunnel out, so a fresh card boots without the tunnel secret.

### Image registry

`nix/zot.nix` runs Zot on `firefly-pi` as a systemd service, not a pod, so it never depends on its own image. It listens on `127.0.0.1:5000` and keeps its blobs in `/mnt/hdd/zot`. Like k3s, it stays down when the hard drive is missing. Tailscale Serve publishes it at `https://firefly-pi.tail868a2f.ts.net:5443` with a real certificate, so Docker needs no insecure-registry setting. `/etc/rancher/k3s/registries.yaml` points k3s on `firefly-pi` at the loopback port for that name. Agents would pull through Serve; no agent has tried yet.

A push sends only the layers the registry doesn't have, and k3s can pull an image again after garbage-collecting it. There is no auth: anyone on the tailnet can push and pull, which is why outside users wait for registry auth (Batch 6, D3). Zot's daily GC removes blobs that no tag references. It keeps every tag, and each ship adds one, so the store grows until tag retention is added.

Check it from the Mac:

```bash
curl -s https://firefly-pi.tail868a2f.ts.net:5443/v2/_catalog
```

### Dashboard

`dashboard/` is one read-only page with each app's copies, restarts, CPU and memory, plus current problems, crash logs, node load and hard drive space. It is built but not deployed yet. `deploy/monitoring.yaml` runs VictoriaMetrics, which keeps 30 days of figures on the hard drive. `nix/node-metrics.nix` reports each Pi's own load.

The dashboard has no login and shows logs, so it is tailnet only: it will be at `https://firefly-pi.tail868a2f.ts.net:9443`. To see it with sample data, run `npm install` and `npm run dev:sample` in `dashboard/`. [dashboard/README.md](dashboard/README.md) covers live data and the rollout.

### Public URLs

One Cloudflare Tunnel, run by `services.cloudflared` in `nix/tunnel.nix`, carries every `*.diamondjdev.me` request to Traefik on the Pi. A proxied wildcard DNS record points at the tunnel, and Cloudflare's free certificate handles HTTPS. To publish a new app, give its Ingress `host: <app>.diamondjdev.me`. Nothing changes on the Cloudflare side. Unknown hostnames get Traefik's 404.

Keep hostnames one label deep (`app.diamondjdev.me`, `app-pr-3.diamondjdev.me`). The free certificate covers `*.diamondjdev.me` only, so `app.pf.diamondjdev.me` fails HTTPS. Explicit DNS records such as `emailer` win over the wildcard and never reach the tunnel.

Only Tailscale reaches whoami now, at `http://whoami.100.79.119.115.nip.io`.

#### Rotating the tunnel credentials

The tunnel credentials live in `nix/tunnel-credentials.json`, encrypted for the `admin` and `firefly-pi` keys only. Rotating them takes every public app offline from the first command until the deploy at the end. Run these on the Mac. They need `~/.cloudflared/cert.pem`, which `cloudflared tunnel login` creates.

```bash
cloudflared tunnel delete --force firefly
cloudflared tunnel create firefly
cloudflared tunnel route dns --overwrite-dns firefly '*.diamondjdev.me'
cd nix
sops --config .sops.yaml encrypt --input-type binary --output-type json \
  --filename-override tunnel-credentials.json ~/.cloudflared/<uuid>.json > tunnel-credentials.json
```

`delete` refuses while the Pi is connected unless you pass `--force`, and `route dns` refuses to repoint the existing wildcard record unless you pass `--overwrite-dns`. `create` prints the new tunnel ID, which is the `<uuid>` in the last command. Put that ID in `nix/tunnel.nix`, delete `~/.cloudflared/<uuid>.json`, then run `nix/deploy.sh`.

#### Adding an agent Pi

Cluster traffic runs over Tailscale, so this needs no router changes. `firefly-pi` must already be running the Tailscale-based k3s config. Replace `N` with 2, 3 or 4 for app workers, or 5 for the builder.

1. Flash the reusable image, boot the Pi and log in to Tailscale under its final name:

   ```bash
   ssh firefly-new.local sudo tailscale up --hostname=firefly-pi-N
   ```

2. Print the card's recipient:

   ```bash
   ssh-keyscan -t ed25519 firefly-new.local 2>/dev/null | docker exec -i firefly-nix nix run nixpkgs#ssh-to-age
   ```

3. In `nix/.sops.yaml`, add it under `keys` as `&firefly-pi-N` and list `*firefly-pi-N` in the `k3s-agent-token.json` rule. Never add it through the `wifi-image` key. Then rewrap the token:

   ```bash
   SOPS_AGE_KEY_FILE="$HOME/.config/sops/age/keys.txt" \
     sops --config nix/.sops.yaml updatekeys --yes nix/k3s-agent-token.json
   ```

4. Deploy and check that the node joined:

   ```bash
   bash nix/deploy.sh firefly-pi-N
   ssh firefly-pi sudo k3s kubectl get nodes -o wide
   ```

`nix/k3s-agent-token.json` holds the server's existing agent token. A replacement card needs its old recipient swapped for the new one before step 4, because sops-nix installs no secrets at all when one fails.

#### Before the first deploy to a reflashed card

`nix/deploy.sh` switches the Pi to `firefly-pi`, which needs the tunnel secret. A reflashed card has a new SSH host key, so it can't decrypt that secret, and sops-nix installs no secrets at all when one fails. The deploy would leave the card without Wi-Fi after its next reboot. Print the card's recipient first:

```bash
ssh-keyscan -t ed25519 firefly-new.local 2>/dev/null | docker exec -i firefly-nix nix run nixpkgs#ssh-to-age
```

Replace `&firefly-pi` in `nix/.sops.yaml` with that recipient and rewrap both files with the admin key:

```bash
SOPS_AGE_KEY_FILE="$HOME/.config/sops/age/keys.txt" \
  sops --config nix/.sops.yaml updatekeys --yes nix/secrets.yaml
SOPS_AGE_KEY_FILE="$HOME/.config/sops/age/keys.txt" \
  sops --config nix/.sops.yaml updatekeys --yes nix/tunnel-credentials.json
```

The card joins the tailnet as a new machine. Remove the old `firefly-pi` machine in the Tailscale admin console first, or the new one gets a suffixed name. Then log the card in and print its new address:

```bash
ssh firefly-new.local sudo tailscale up --hostname=firefly-pi
ssh firefly-new.local tailscale ip -4
```

Put that address in `controlPlaneIp` in `nix/flake.nix` and `CONTROL_PLANE` in `nix/tests/test_config.py`. k3s won't start on the server until it can find its Tailscale address, and agents dial the address in the flake. Then deploy the server, followed by each agent so it picks up the new address:

```bash
bash nix/deploy.sh
bash nix/deploy.sh firefly-pi-N
```

A server rebuilt without its old `/var/lib/rancher/k3s` starts a new cluster with a new agent token. In that case, re-encrypt `nix/k3s-agent-token.json` with the token from `/var/lib/rancher/k3s/server/agent-token` on the server before deploying the agents.

Deploy `firefly-pi` to one Pi only. A second Pi running the same tunnel would receive a share of the public requests on its own separate cluster.

Run the script regression checks with `node --test deploy/scripts.test.mjs`. Frontend HTTP tests need a running app; set `TEST_URL` if it does not use port 3000.

## At a glance

| **What you deploy**    | Static sites, single-container apps, and multi-container projects (including their own Postgres/Redis containers) |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **How you deploy**     | `git push`, the `pf` CLI, or the web dashboard                                                                    |
| **What you get**       | `myapp.<domain>` over HTTPS, plus a preview URL for every pull request                                            |
| **What it runs on**    | 5× Raspberry Pi 5 (8GB) + 2× 1TB USB hard drives                                                                  |
| **Open ports at home** | **Zero.** All traffic arrives through a Cloudflare Tunnel                                                         |

---

## How it works

Every request comes in through Cloudflare. Every deploy, no matter where it starts, becomes an `App` resource that a Rust operator turns into running containers.

<img src="docs/diagrams/all-traffic-enters-via-the-tunnel-the-operator-tur.svg" alt="All traffic enters via the tunnel; the operator turns App resources into pods" width="100%">

---

## The hardware

Each Pi gets one job. **Anything worth keeping lives on a USB hard drive, not an SD card.**

| Node | Arch | Job | Serves apps? |
|---|---|---|:---:|
| Pi 1 | arm64 | Only k3s server, Ethernet, tunnel, image registry, databases, backups | Stateful services |
| Pi 2 to 4 | arm64 | Stateless workers over Wi-Fi | ✅ |
| Pi 5 | arm64 | Dedicated native image builder | ❌ |

An always-on desktop can take over Pi 1's job later. The whole cluster is defined in **one NixOS flake**, so every node can be rebuilt from scratch with one command.

---

## Deploying an app

This section is the plan. To host an app today, follow [docs/hosting-an-app.md](docs/hosting-an-app.md).

Three front doors, one path. They all end with the API writing an `App` resource.

<img src="docs/diagrams/one-push-flows-through-build-registry-and-operator.svg" alt="One push flows through build, registry and operator to a preview URL" width="100%">

```bash
# or skip GitHub entirely
cd my-project
pf deploy            # uploads source, streams build logs, prints the URL
pf logs my-project -f
pf env set API_KEY=...
```

---

## Building images

Pi 5 builds every image natively for arm64, away from the machine that holds the control plane and data. `firefly init` writes a Dockerfile template for your stack. Multi-arch builds wait until an always-on desktop joins the cluster.

---

## Multi-container projects

Projects can bring their own database. Describe the services in a compose-style file you can also run locally:

```yaml
# firefly.compose.yml
services:
  web:
    build: ./Dockerfile
    ports: ["3000"]        # the one public service
    environment:
      DATABASE_URL: postgres://app@db:5432/app
    depends_on: [db]
    tier: small
  db:
    image: postgres:17
    volumes: [pgdata:/var/lib/postgresql/data]
    tier: large
volumes:
  pgdata:
```

<img src="docs/diagrams/each-project-gets-its-own-namespace-only-one-servi.svg" alt="Each project gets its own namespace; only one service is public" width="100%">

- Each project gets its **own namespace**. Other projects can't reach in.
- Services with volumes land only on **Pi 1's USB drive** and are backed up nightly to the second drive.
- Outbound internet is open, so external databases always work too.

### Size tiers

| Tier | Memory | CPU request | Good for |
|---|---:|---:|---|
| 🟢 nano | 128 MB | 0.1 | Static sites, tiny APIs |
| 🟡 small | 512 MB | 0.5 | Node/Python apps, Redis |
| 🔴 large | 2 GB | 1.0 | Postgres, heavier apps |

---

## Preview deployments

Every pull request gets its own URL and its own fresh database. Idle previews sleep so they don't eat Pi memory, and at most two preview databases stay awake at once.

<img src="docs/diagrams/idle-previews-sleep-and-every-preview-is-gone-with.svg" alt="Idle previews sleep, and every preview is gone within 7 days" width="100%">

---

## Security model

<img src="docs/diagrams/nothing-at-home-accepts-inbound-connections-traffi.svg" alt="Nothing at home accepts inbound connections; traffic rides the tunnel" width="100%">

- **No open ports.** The home IP stays hidden behind Cloudflare.
- **Dashboard and API** sit behind Cloudflare Access (GitHub login). The only exception is the GitHub webhook, which is verified by its signature.
- **Secrets** are stored as Kubernetes Secrets, encrypted at rest. They're set through the CLI or dashboard and never baked into images.

---

## Observability

| Signal | Tooling | Where you see it |
|---|---|---|
| 📜 Logs | Vector → VictoriaLogs | `pf logs -f`, dashboard tail |
| 📈 Metrics | VictoriaMetrics + node exporter | Per-app usage vs. tier limit |
| 🌡️ Node health | `vcgencmd`, smart plug | Pi temps, throttling, cluster wattage and cost |

---

## Roadmap

<img src="docs/diagrams/your-portfolio-site-moves-home-at-the-end-of-phase.svg" alt="Your portfolio site moves home at the end of phase 1" width="100%">

---

## Repository layout (planned)

```
firefly/
├── nix/          # flake: every node's OS, k3s, secrets keys
├── operator/     # Rust · kube-rs controller for the App resource
├── waker/        # Rust · wakes sleeping previews on request
├── builder/      # Rust · build jobs on the arm64 builder
├── api/          # TypeScript · REST API + GitHub App webhooks
├── dashboard/    # TypeScript · web UI (read-only version built)
├── cli/          # TypeScript · the `pf` command
└── templates/    # Dockerfile templates per stack
```

---

## Why build this?

- **Cheap.** Hardware I already own, and the Pis sip power.
- **Fast.** One push to a live URL, with previews on every PR.
- **Learning.** A real Kubernetes operator in Rust, an image build pipeline, and a cluster defined in NixOS.

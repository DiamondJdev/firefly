<!-- bt-project: phoenix-firefly -->
# Roadmap

Each phase ends in a gate that has to pass on real hardware, including after a node reboot. [architecture.md](architecture.md) has the design and the open questions.

## Phase 0: Foundation

- [x] NixOS flake and k3s server
- [x] Cloudflare Tunnel
- [x] Zot registry
- [x] Landing page deployed
- [x] Join Pi #2
- [ ] Join Pis #3 to #5

## Phase 1: Deploy core

- [ ] Rust operator v0
- [ ] TypeScript API and CLI
- [ ] BuildKit builds on Pi #5
- [ ] Automatic subdomains
- [ ] Host the portfolio site

## Phase 2: Previews

- [ ] GitHub App and preview URLs
- [ ] Rust waker
- [ ] Delete previews after 7 days

## Phase 3: Projects and data

- [ ] Nightly restic backups to HDD 2. Do this one early, because HDD 1 already holds BT's volume and has no backups.
- [ ] Compose subset, volumes and size tiers

## Phase 4: Visibility

- [x] Read-only dashboard and metrics
- [ ] Node metrics on Pi #2. It was offline when the dashboard was deployed.
- [ ] Dashboard controls and live logs

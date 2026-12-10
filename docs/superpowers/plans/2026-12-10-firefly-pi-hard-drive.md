# Hard Drive on firefly-pi Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One USB hard drive on `firefly-pi` holds every k3s local-path volume, so an app's data lives on the drive instead of the SD card.

**Architecture:** A new `nix/hdd.nix`, imported only by `firefly-pi`, mounts the drive by filesystem label at `/mnt/hdd`, points k3s's bundled local-path provisioner at `/mnt/hdd/k3s-storage`, adds the `storage=hdd` node label, and makes k3s wait for the mount. The k3s data directory, the registry and backups stay out of scope.

**Tech Stack:** NixOS (nixos-raspberrypi flake), k3s, ext4, Python unittest over `nix eval`.

**Spec:** The owner's request in chat on 2026-12-10 (one drive on Pi #1, the project needs its data on a hard drive, no backups), plus "Hardware roles" and the storage decision row in `docs/architecture.md`.

## Global Constraints

- Pi #1 (`firefly-pi`) only. No agent config changes.
- One drive. No backups and no HDD 2 work.
- Mount point `/mnt/hdd`, filesystem label `firefly-hdd`, ext4, local-path directory `/mnt/hdd/k3s-storage`.
- Every command that reaches `firefly-pi` (`ssh firefly-pi ...`, `nix/deploy.sh`) needs the owner's approval for that run.
- `mkfs` erases the drive. Run it only after the owner confirms the device's model, size and serial in chat.
- `git add nix/hdd.nix` before deploying. `deploy.sh` copies tracked files only.
- Don't move `/var/lib/rancher/k3s`. A data-dir move on a live server is a separate plan.
- Run the Nix tests from the main checkout on branch `feat/firefly-pi-hdd`. The `firefly-nix` container works in `/work`, which mounts the main checkout, so a separate worktree is invisible to it. Confirm with `docker inspect firefly-nix --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{"\n"}}{{end}}'`. Commit or stash any other branch's work before switching.

## Review Focus

- **Drive missing at boot:** the Pi still boots and SSH works (`nofail`), but k3s does not start, so no volume data lands on the SD card. Pinned by `test_k3s_waits_for_the_hard_drive` (Task 1) and Task 3 Step 6.
- **Existing node never gets the new label:** k3s applies `--node-label` only when a node registers, so the flag alone won't label the running `firefly-pi`. Task 3 Step 4 labels it by hand and checks.
- **Volumes created before this change:** a PV keeps the path it was created with. Task 3 Step 1 lists existing PVs before the deploy.
- **Drive underpowered:** a Pi 5 on a non-official supply limits USB current, and a bus-powered drive can drop off under load. Task 2 Step 1 checks the supply and Task 3 Step 5 checks throttling and the kernel log.
- **Wrong disk formatted:** Task 2 Step 2 identifies the device by model and serial before `mkfs`.

---

### Task 1: Nix config for the drive

**Files:**
- Create: `nix/hdd.nix`
- Modify: `nix/flake.nix` (add `./hdd.nix` to the `firefly-pi` module list)
- Test: `nix/tests/test_config.py` (`ClusterHostTests`)

**Interfaces:**
- Produces: on `firefly-pi`, `fileSystems."/mnt/hdd"` and the k3s flags `--default-local-storage-path=/mnt/hdd/k3s-storage` and `--node-label=storage=hdd`. `services.k3s.extraFlags` is a list option, so these merge with the flags in `nix/k3s-server.nix`.

- [ ] **Step 1: Write the failing tests**

Add these keys to the `--apply` expression in `ClusterHostTests.setUpClass`:

```nix
hddDevice = c.fileSystems."/mnt/hdd".device or null;
hddFsType = c.fileSystems."/mnt/hdd".fsType or null;
hddOptions = c.fileSystems."/mnt/hdd".options or [ ];
k3sMounts = c.systemd.services.k3s.unitConfig.RequiresMountsFor or null;
```

Then add:

```python
def test_volumes_live_on_the_hard_drive(self):
    server = self.hosts["firefly-pi"]
    self.assertEqual(server["hddDevice"], "/dev/disk/by-label/firefly-hdd")
    self.assertEqual(server["hddFsType"], "ext4")
    self.assertIn("nofail", server["hddOptions"])
    self.assertIn("--default-local-storage-path=/mnt/hdd/k3s-storage", server["flags"])
    self.assertIn("--node-label=storage=hdd", server["flags"])
    for name in self.AGENTS:
        self.assertIsNone(self.hosts[name]["hddDevice"])
        self.assertFalse(any("storage" in flag for flag in self.hosts[name]["flags"]))

def test_k3s_waits_for_the_hard_drive(self):
    # Without the drive, k3s must stay down rather than write volumes to the SD card.
    self.assertIn("/mnt/hdd", str(self.hosts["firefly-pi"]["k3sMounts"]))
    for name in self.AGENTS:
        self.assertIsNone(self.hosts[name]["k3sMounts"])
```

- [ ] **Step 2: Run the tests and see them fail**

Run (repo root, builder container running):

```bash
docker exec firefly-nix sh -c '
  tools=$(nix build --no-link --print-out-paths ./nix#image-tools) &&
  export PATH="$tools/bin:$PATH" &&
  PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s nix/tests -v
'
```

Expected: the two new tests FAIL. All the others pass.

- [ ] **Step 3: Create `nix/hdd.nix` and import it for `firefly-pi`**

Set `fileSystems."/mnt/hdd"` with `device = "/dev/disk/by-label/firefly-hdd"`, `fsType = "ext4"`, and `options = [ "nofail" "noatime" "x-systemd.device-timeout=30s" ]`. Append the two k3s flags to `services.k3s.extraFlags`. Set `systemd.services.k3s.unitConfig.RequiresMountsFor = "/mnt/hdd"`. Put a one-line comment above `RequiresMountsFor` saying that it keeps volumes off the SD card when the drive is missing. In `nix/flake.nix`, add `./hdd.nix` to the `firefly-pi` list next to `./tunnel.nix`. Then run `git add nix/hdd.nix`, because the flake only sees tracked files and the eval fails without it.

- [ ] **Step 4: Run the tests and see them pass**

Run the Step 2 command. Expected: every test passes.

- [ ] **Step 5: Commit**

```bash
git add nix/hdd.nix nix/flake.nix nix/tests/test_config.py
git commit -m "feat: mount a hard drive on firefly-pi for k3s volumes"
```

### Task 2: Connect and format the drive (owner present)

**Files:** none. Hardware and one-time commands on `firefly-pi`, each approved by the owner.

**Interfaces:**
- Produces: an ext4 filesystem labelled `firefly-hdd` on the drive, plugged into `firefly-pi`. Task 3 relies on `/dev/disk/by-label/firefly-hdd` existing.

- [ ] **Step 1: Check power before plugging in**

Ask the owner which power supply `firefly-pi` uses and whether the drive has its own power. A drive with its own adapter is fine on any supply. A bus-powered 2.5" drive needs the official 27W (5V 5A) supply. If it has neither, stop and ask the owner for a powered hub before going on.

- [ ] **Step 2: Identify the drive**

With the drive plugged in, run (approved): `ssh firefly-pi lsblk -o NAME,SIZE,MODEL,SERIAL,LABEL,MOUNTPOINTS`. Show the output to the owner. They confirm which device (for example `sda`) is the new drive, matching its model and size. The SD card is `mmcblk0` and must never be the target.

- [ ] **Step 3: Format it**

After the owner confirms the device and agrees it will be erased: `ssh firefly-pi sudo mkfs.ext4 -L firefly-hdd /dev/<device>`. Format the whole disk, with no partition table, so the label sits on `/dev/<device>` itself.

- [ ] **Step 4: Check the label**

Run `ssh firefly-pi ls -l /dev/disk/by-label/`. Expected: `firefly-hdd` points at the device from Step 2.

### Task 3: Deploy, label the node, verify, update docs

**Files:**
- Modify: `README.md` ("Single-Pi workflow": add a short "Hard drive" subsection)
- Modify: `docs/hosting-an-app.md` (the "Limits" bullet about USB drives, plus a PersistentVolumeClaim example)
- Modify: `AGENTS.md` ("What runs today" list and the `nix/` rows of "Where things live")

**Interfaces:**
- Consumes: `nix/hdd.nix` from Task 1 and the labelled drive from Task 2.

- [ ] **Step 1: Record existing volumes**

Run (approved): `ssh firefly-pi sudo k3s kubectl get pv -o wide`. Write down any PVs. Their data stays at the old SD-card path after this change. Tell the owner about any that matter.

- [ ] **Step 2: Deploy**

Run (approved): `bash nix/deploy.sh`. Expected: the rebuild exits 0.

- [ ] **Step 3: Check the mount and the provisioner**

Run (approved) `ssh firefly-pi findmnt /mnt/hdd`. Expected: the `firefly-hdd` device, mounted as ext4.

Then run `ssh firefly-pi sudo k3s kubectl -n kube-system get configmap local-path-config -o yaml`. Expected: it lists `/mnt/hdd/k3s-storage`. If it still shows the old path, restart k3s once (approved, `ssh firefly-pi sudo systemctl restart k3s`) and check again.

- [ ] **Step 4: Label the running node**

Run (approved): `ssh firefly-pi sudo k3s kubectl label node firefly-pi storage=hdd`. Then `ssh firefly-pi sudo k3s kubectl get node firefly-pi --show-labels`. Expected: both `role=control` and `storage=hdd` are listed.

- [ ] **Step 5: Smoke-test a volume**

Apply (approved) a throwaway PVC named `hdd-smoke` (1Gi, `storageClassName: local-path`) and a busybox pod with `nodeSelector: storage: hdd` that runs `sh -c 'echo ok > /data/ok && sleep 3600'` with the claim mounted at `/data`. Expected: `ssh firefly-pi sudo find /mnt/hdd/k3s-storage -name ok` finds the file.

Also check power under load: `ssh firefly-pi vcgencmd get_throttled` should print `throttled=0x0`, and `ssh firefly-pi sudo dmesg | grep -i -E 'usb.*disconnect|under-voltage'` should print nothing new. Then delete the pod and the PVC.

- [ ] **Step 6: Check behavior with the drive missing (owner present)**

With the owner's agreement, unplug the drive and reboot (approved). Expected: SSH works, `systemctl status k3s` shows it waiting or failed on the mount, and `/mnt/hdd/k3s-storage` does not exist on the SD card. Plug the drive back in, then run `sudo systemctl start k3s`. Expected: the node returns `Ready`. Skip this step if the owner declines, and say so in the PR test plan.

- [ ] **Step 7: Update docs**

In the README, add a "Hard drive" subsection under "Single-Pi workflow". It covers the label and mount point, the fact that every local-path volume lives at `/mnt/hdd/k3s-storage`, that k3s won't start without the drive (recover with `sudo systemctl start k3s` after plugging it in), that there are no backups, and the format command from Task 2.

In `docs/hosting-an-app.md`, replace the "No USB drives" bullet. Volumes now land on the hard drive with no backups. Add a short PVC example (`storageClassName: local-path`) mounted into the template.

In AGENTS.md, add the drive to "What runs today" and `nix/hdd.nix` to "Where things live".

Invoke `humanizer:humanizer` on the new prose.

- [ ] **Step 8: Commit**

```bash
git add README.md docs/hosting-an-app.md AGENTS.md
git commit -m "docs: describe the firefly-pi hard drive"
```

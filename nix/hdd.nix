# One USB hard drive on firefly-pi holds every k3s local-path volume. No backups.
{ config, ... }:
{
  fileSystems."/mnt/hdd" = {
    device = "/dev/disk/by-label/firefly-hdd";
    fsType = "ext4";
    # nofail keeps the Pi bootable (and reachable over SSH) when the drive is missing.
    # The timeout leaves hdd-rescan time to bring a slow drive up.
    options = [ "nofail" "noatime" "x-systemd.device-timeout=5min" ];
  };
  services.k3s.extraFlags = [
    "--default-local-storage-path=/mnt/hdd/k3s-storage"
    "--node-label=storage=hdd"
  ];
  # Without the drive, k3s stays down instead of writing volumes to the SD card.
  systemd.services.k3s.unitConfig.RequiresMountsFor = "/mnt/hdd";

  # On a cold boot the WD Elements can stay "becoming ready" past the kernel's spin-up
  # wait, so the kernel attaches it as a 0-byte disk with no label. Rescanning it once
  # it's ready, then retriggering udev, brings the label up.
  systemd.services.hdd-rescan = {
    description = "Rescan a hard drive that came up empty";
    unitConfig.DefaultDependencies = false;
    after = [ "systemd-udevd.service" ];
    before = [ "mnt-hdd.mount" ];
    wantedBy = [ "mnt-hdd.mount" ];
    path = [ config.systemd.package ];
    serviceConfig.Type = "oneshot";
    # 14 tries of at most 20s each stay inside the mount's 5-minute device timeout.
    script = ''
      for _ in $(seq 14); do
        [ -e /dev/disk/by-label/firefly-hdd ] && exit 0
        for disk in /sys/block/sd*; do
          if [ -e "$disk/size" ] && [ "$(cat "$disk/size")" = 0 ]; then
            echo 1 > "$disk/device/rescan" || true
          fi
        done
        udevadm trigger --action=change --subsystem-match=block
        udevadm settle --timeout=10 || true
        sleep 10
      done
      echo "firefly-hdd never appeared; check the drive's cable and power" >&2
      exit 1
    '';
  };
}

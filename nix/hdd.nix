# One USB hard drive on firefly-pi holds every k3s local-path volume. No backups.
{
  fileSystems."/mnt/hdd" = {
    device = "/dev/disk/by-label/firefly-hdd";
    fsType = "ext4";
    # nofail keeps the Pi bootable (and reachable over SSH) when the drive is missing.
    options = [ "nofail" "noatime" "x-systemd.device-timeout=30s" ];
  };
  services.k3s.extraFlags = [
    "--default-local-storage-path=/mnt/hdd/k3s-storage"
    "--node-label=storage=hdd"
  ];
  # Without the drive, k3s stays down instead of writing volumes to the SD card.
  systemd.services.k3s.unitConfig.RequiresMountsFor = "/mnt/hdd";
}

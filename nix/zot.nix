# Zot image registry on firefly-pi: a host service rather than a pod, so it never pulls its own
# image and is up before k3s. Blobs live on HDD 1. The Mac pushes over tailnet HTTPS on 5443;
# k3s here pulls over loopback. No auth: tailnet only until Batch 6 (D3).
{ config, pkgs, ... }:
let
  registry = "firefly-pi.tail868a2f.ts.net:5443";
  storage = "/mnt/hdd/zot";
  # Zot isn't in the pinned nixpkgs. The minimal build has no UI, search or sync; GC is core.
  # Flat hash, so it matches the sha256 GitHub publishes for the asset (executable = true would hash the NAR).
  zotBinary = pkgs.fetchurl {
    url = "https://github.com/project-zot/zot/releases/download/v2.1.24/zot-linux-arm64-minimal";
    hash = "sha256-bMHEmPBHOM42R3p2bMEMbOuR9kOpS4rXLlcjcG0pYto=";
  };
  # The release binary asks for /lib/ld-linux-aarch64.so.1, which NixOS doesn't have.
  zot = pkgs.stdenv.mkDerivation {
    pname = "zot";
    version = "2.1.24";
    src = zotBinary;
    dontUnpack = true;
    nativeBuildInputs = [ pkgs.autoPatchelfHook ];
    installPhase = "install -Dm755 $src $out/bin/zot";
  };
  etc = config.environment.etc;
in
{
  environment.etc."zot/config.json".text = builtins.toJSON {
    distSpecVersion = "1.1.1";
    # ponytail: GC drops unreferenced blobs only; every ship's tag stays. Add storage.retention if the drive fills.
    storage = {
      rootDirectory = storage;
      gc = true;
      gcDelay = "1h";
      gcInterval = "24h";
    };
    http = {
      address = "127.0.0.1";
      port = "5000";
    };
    log.level = "info";
  };

  # JSON is YAML. k3s reads this only at start, hence the restart trigger.
  environment.etc."rancher/k3s/registries.yaml".text = builtins.toJSON {
    mirrors.${registry}.endpoint = [ "http://127.0.0.1:5000" ];
  };

  users.users.zot = {
    isSystemUser = true;
    group = "zot";
  };
  users.groups.zot = { };

  systemd.services.zot = {
    description = "Zot image registry";
    wantedBy = [ "multi-user.target" ];
    after = [ "network.target" ];
    restartTriggers = [ etc."zot/config.json".source ];
    # Like k3s: with no drive, stay down rather than write blobs to the SD card.
    unitConfig.RequiresMountsFor = "/mnt/hdd";
    serviceConfig = {
      User = "zot";
      Group = "zot";
      # Made here, after the mount, not by tmpfiles, which can run before a slow drive appears.
      ExecStartPre = "+${pkgs.coreutils}/bin/install -d -o zot -g zot -m 0750 ${storage}";
      ExecStart = "${zot}/bin/zot serve /etc/zot/config.json";
      Restart = "on-failure";
      RestartSec = 5;
      # Architecture budgets 1GB for Zot, VictoriaMetrics and VictoriaLogs together.
      MemoryMax = "384M";
      ProtectSystem = "strict";
      ProtectHome = true;
      PrivateTmp = true;
      NoNewPrivileges = true;
      # "-": missing on the first start, until ExecStartPre makes it.
      ReadWritePaths = [ "-${storage}" ];
    };
  };

  # wants, not requires: a Zot crash mustn't take the cluster down. Running pods survive the restart.
  systemd.services.k3s = {
    wants = [ "zot.service" ];
    after = [ "zot.service" ];
    restartTriggers = [ etc."rancher/k3s/registries.yaml".source ];
  };

  # Same pattern as bt-serve.nix. Real HTTPS, so Docker needs no insecure-registry setting.
  systemd.services.zot-tailscale-serve = {
    description = "Tailscale Serve for the Zot registry";
    after = [
      "tailscaled.service"
      "zot.service"
    ];
    wants = [ "tailscaled.service" ];
    wantedBy = [ "multi-user.target" ];
    path = [ config.services.tailscale.package ];
    serviceConfig = {
      Type = "oneshot";
      RemainAfterExit = true;
      Restart = "on-failure";
      RestartSec = 15;
    };
    script = "tailscale serve --bg --https=5443 http://127.0.0.1:5000";
    preStop = "tailscale serve --https=5443 off";
  };
}

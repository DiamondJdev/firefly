# The dashboard (deploy/dashboard.yaml) has no login, so like BT it listens on this node's
# loopback and Tailscale Serve is the only way in.
{ config, ... }:
{
  systemd.services.dashboard-tailscale-serve = {
    description = "Tailscale Serve for the dashboard";
    after = [ "tailscaled.service" ];
    wants = [ "tailscaled.service" ];
    wantedBy = [ "multi-user.target" ];
    path = [ config.services.tailscale.package ];
    serviceConfig = {
      Type = "oneshot";
      RemainAfterExit = true;
      # tailscaled can be up before it's logged in; try again until it is.
      Restart = "on-failure";
      RestartSec = 15;
    };
    script = "tailscale serve --bg --https=9443 http://127.0.0.1:3100";
    preStop = "tailscale serve --https=9443 off";
  };
}

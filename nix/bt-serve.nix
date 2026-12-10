# BT (bt-assistant) has no login, so it gets no Ingress: its pod listens on this node's
# loopback and Tailscale Serve is the only way in, over HTTPS on the tailnet. Port 8443
# because k3s's ServiceLB holds 80 and 443 for Traefik.
{ config, ... }:
{
  systemd.services.bt-tailscale-serve = {
    description = "Tailscale Serve for BT";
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
    script = "tailscale serve --bg --https=8443 http://127.0.0.1:8080";
    preStop = "tailscale serve --https=8443 off";
  };
}

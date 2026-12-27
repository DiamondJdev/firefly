# CPU, memory, disk and temperature figures for VictoriaMetrics (deploy/monitoring.yaml).
# Port 9100 stays out of allowedTCPPorts: Tailscale and pod traffic are trusted, the LAN isn't.
{
  services.prometheus.exporters.node.enable = true;
}

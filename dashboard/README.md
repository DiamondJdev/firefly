# Firefly dashboard

One read-only page showing what each app and pod on Firefly is using, and what needs attention. The design is in [docs/superpowers/specs/2026-12-24-dashboard-design.md](../docs/superpowers/specs/2026-12-24-dashboard-design.md).

## Run it with sample data

```bash
npm install
npm run dev:sample
```

Open http://127.0.0.1:3100. The page says "Sample data" at the top.

## Checks

```bash
npm run typecheck
npm test
npm run build
```

## Run it on the Mac with live data

This needs the owner's approval, because it reaches `firefly-pi`. `deploy/monitoring.yaml` must already be applied.

1. Save the cluster's public CA certificate and look up the address of VictoriaMetrics:

   ```bash
   ssh firefly-pi "sudo k3s kubectl get cm kube-root-ca.crt -o jsonpath='{.data.ca\.crt}'" > .env.ca.crt
   ssh firefly-pi "sudo k3s kubectl -n monitoring get svc victoria-metrics -o jsonpath='{.spec.clusterIP}'"
   ```

2. Write `.env.local` with a token that lasts eight hours. Git ignores every `.env*` file here.

   ```bash
   (umask 077; {
     echo "KUBE_API_URL=https://100.79.119.115:6443"
     echo "METRICS_URL=http://127.0.0.1:8428"
     echo "KUBE_TOKEN=$(ssh firefly-pi sudo k3s kubectl create token dashboard --duration=8h)"
   } > .env.local)
   ```

3. In a second terminal, open a tunnel to the address from step 1:

   ```bash
   ssh -N -L 8428:CLUSTER_IP:8428 firefly-pi
   ```

4. Start the page:

   ```bash
   NODE_EXTRA_CA_CERTS="$PWD/.env.ca.crt" npm run dev
   ```

Delete `.env.local` and `.env.ca.crt` when you finish.

## Deploy

Each command needs the owner's approval. Run them from the repository root.

```bash
git add nix && bash nix/deploy.sh firefly-pi && bash nix/deploy.sh firefly-pi-2
ssh firefly-pi sudo k3s kubectl apply -f - < deploy/monitoring.yaml
deploy/ship.sh dashboard dashboard deploy/dashboard.yaml
```

The page is then at https://firefly-pi.tail868a2f.ts.net:9443 for any device on the tailnet. CPU figures take about a minute to appear. Later changes to the page need only the last command.

The first pull of a new image takes several minutes, because k3s unpacks it onto the SD card. `ship.sh` can lose its connection or time out while that happens. Check on the pod before you run it again:

```bash
ssh firefly-pi sudo k3s kubectl get pods -l app=dashboard
```

## Settings

| Variable | Meaning |
|---|---|
| `METRICS_URL` | VictoriaMetrics address |
| `KUBE_API_URL`, `KUBE_TOKEN` | Kubernetes API address and token. A pod uses its service account instead. |
| `NODE_EXTRA_CA_CERTS` | File with the cluster's CA certificate |
| `FIREFLY_SOURCE=sample` | Use sample data and contact nothing |

The thresholds for problems are in `lib/limits.ts`.

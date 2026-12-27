# Hosting an app on Firefly

Read this before you put a project on the cluster. It covers what works today. The `pf deploy` flow in the README and `docs/architecture.md` is planned and does not exist yet.

## Start here: `dj deploy`

If the project runs with docker compose, use `dj deploy` from the [djCLI](https://github.com/DiamondJdev/djCLI) repo. It needs no manifest and no checkout of this repo. Save the server once:

```bash
dj deploy host add firefly --ssh firefly-pi --domain diamondjdev.me --registry firefly-pi.tail868a2f.ts.net:5443
```

Then, from the project's folder:

```bash
dj deploy doctor   # says what would stop a deploy
dj deploy up       # prints https://<name>.diamondjdev.me
```

Each project gets its own namespace, and other projects can't reach it. Env values go into Kubernetes Secrets. `dj deploy status`, `logs`, `rollback` and `down` manage it afterwards.

The rest of this page is for apps that need a hand-written manifest and `ship.sh`: tailnet-only apps, cron jobs, host networking, or more than one container in a pod.

## Which Pi your app goes on

Every app goes on `firefly-pi` for now. `deploy/ship.sh` pushes your image to the Zot registry on `firefly-pi` (`firefly-pi.tail868a2f.ts.net:5443`), and k3s pulls it from there. Other nodes should be able to pull through Tailscale Serve, but none has tried yet, so keep pinning apps to `firefly-pi`.

| Hostname | Status | Role today | Planned role | Put apps here? |
|---|---|---|---|---|
| `firefly-pi` | Live | k3s server (SQLite), Ethernet, Cloudflare Tunnel, Zot registry, volumes on HDD 1, every app | Same, plus backups on HDD 2 | Yes |
| `firefly-pi-2` | Live | k3s agent over Tailscale, label `serve=true` | Stateless app worker | Not until a pull from the registry is tested |
| `firefly-pi-3`, `firefly-pi-4` | Config only, not joined | None | Stateless app workers | No |
| `firefly-pi-5` | Config only, not joined | None | Image builder, tainted `builder=true:NoSchedule` | Never |
| `firefly-new` | Not a node | Hostname of the flashable bootstrap image | | No |

The configs are in `nix/flake.nix`. The planned roles come from "Hardware roles" in `docs/architecture.md`.

`firefly-pi-2` has no taint, so k3s will schedule your pod there unless you pin it. The template below pins it with `nodeSelector: role: control`, a label that `nix/k3s-server.nix` sets on `firefly-pi`.

## Before you start

- Your project has a Dockerfile that builds for `linux/arm64`. `ship.sh` refuses any other architecture.
- The Pi 5 kernel uses 16K memory pages. Some arm64 binaries built with jemalloc for 4K pages crash at start, so check the pod's logs after the first deploy.
- Docker Desktop is running on the machine that deploys, which is on the tailnet and can SSH to `firefly-pi`.
- You have a checkout of this repo. You can run its `deploy/ship.sh` from any directory, including your app's repo.
- The owner approves each run. `ship.sh` and every `ssh firefly-pi` command reach the live server, and AGENTS.md requires approval for each one.

## Deploy

1. Pick a name: lowercase letters, digits and hyphens, unique on the cluster. It becomes the Deployment name, the image name and, usually, the subdomain.
2. Save this manifest, replacing `myapp` and the port. Keep the word `IMAGE`, which `ship.sh` swaps for the built tag.

   ```yaml
   apiVersion: apps/v1
   kind: Deployment
   metadata:
     name: myapp
   spec:
     replicas: 1
     selector:
       matchLabels:
         app: myapp
     template:
       metadata:
         labels:
           app: myapp
       spec:
         nodeSelector:
           role: control
         containers:
           - name: myapp
             image: IMAGE
             imagePullPolicy: IfNotPresent
             ports:
               - containerPort: 3000
             resources:
               requests:
                 memory: 128Mi
                 cpu: 50m
               limits:
                 memory: 256Mi
   ---
   apiVersion: v1
   kind: Service
   metadata:
     name: myapp
   spec:
     selector:
       app: myapp
     ports:
       - port: 80
         targetPort: 3000
   ---
   apiVersion: networking.k8s.io/v1
   kind: Ingress
   metadata:
     name: myapp
   spec:
     ingressClassName: traefik
     rules:
       - host: myapp.diamondjdev.me
         http:
           paths:
             - path: /
               pathType: Prefix
               backend:
                 service:
                   name: myapp
                   port:
                     number: 80
   ```

   Keep it in the app's own repo, for example `deploy/firefly.yaml`. `deploy/landing.yaml` is the same manifest for the landing page.
3. From your app's repo, with the owner's approval, run this repo's `ship.sh` with the build directory and manifest. Relative paths resolve against the directory you run it from:

   ```bash
   /path/to/firefly/deploy/ship.sh myapp . deploy/firefly.yaml
   ```

   It builds the image, pushes it to the registry, applies the manifest and waits up to two minutes for the rollout.
4. Open `https://myapp.diamondjdev.me`. Cloudflare needs no change, because a wildcard record already sends every subdomain through the tunnel to Traefik.

## Redeploying

Run the same `ship.sh` command again. It tags the image with your app repo's commit, adds a timestamp when that repo has uncommitted changes, and uses `build-<timestamp>` when the build directory isn't a Git repo. A new commit or a dirty tree gets a new tag, so the Deployment rolls out the new image. Shipping the same clean commit twice changes nothing.

## Storing data

Mount a PersistentVolumeClaim for anything the app must keep. Volumes live on `firefly-pi`'s hard drive, so they survive pod restarts and redeploys. Nothing is backed up. Add the claim to the manifest:

```yaml
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: myapp-data
spec:
  accessModes: [ReadWriteOnce]
  storageClassName: local-path
  resources:
    requests:
      storage: 5Gi
```

Then mount it in the Deployment's pod spec:

```yaml
        containers:
          - name: myapp
            volumeMounts:
              - name: data
                mountPath: /data
        volumes:
          - name: data
            persistentVolumeClaim:
              claimName: myapp-data
```

Keep `replicas: 1`, because a local-path volume can't be shared between pods. Anything the app writes outside the volume, such as logs and temp files, stays on the SD card and is lost on redeploy.

## Apps for the tailnet only

An app with no login of its own must not get an Ingress, because every `*.diamondjdev.me` hostname is public through the tunnel. Run it with `hostNetwork: true`, bind it to `127.0.0.1`, and leave out the Service and Ingress. Point its probes at `host: 127.0.0.1`, since kubelet would otherwise probe the node's address. Then add a Tailscale Serve unit on the host, like `nix/bt-serve.nix`, which forwards tailnet HTTPS to that port. Use a port other than 80 and 443, which ServiceLB holds for Traefik. BT (`bt-assistant`, `deploy/firefly.yaml` in that repo) and this repo's dashboard (`deploy/dashboard.yaml`) are the examples. Loopback ports 8080 (BT), 3100 (dashboard) and 5000 (Zot) are taken, and so are Serve ports 8443, 9443 and 5443.

## Limits

- Hostnames stay one label deep: `myapp.diamondjdev.me` works and `myapp.pf.diamondjdev.me` fails HTTPS. The free certificate covers `*.diamondjdev.me` only.
- `firefly-pi` has 8GB of RAM and runs everything, so keep requests and limits small. The landing page asks for 128Mi and is capped at 256Mi.
- Volumes have no backups. If the hard drive dies, their data is gone. If the drive is missing at boot, k3s stays down and every app is offline until it's back.
- `dj deploy` stores env values as Secrets. `ship.sh` has no tooling for them: don't put secrets in the manifest, and ask the owner how to handle them.
- The registry is tailnet only with no auth, and it keeps every tag you push. A redeploy sends only the layers that changed.

## Checking on the app

These read from the live server, so they need approval too:

```bash
ssh firefly-pi sudo k3s kubectl get pods -o wide -l app=myapp
ssh firefly-pi sudo k3s kubectl logs deploy/myapp
```

The kubeconfig on the Pi is root-only, which is why every command uses `sudo k3s kubectl`.

#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 ]]; then
  printf 'Usage: %s <name> <build-dir> <manifest>\n' "$0" >&2
  exit 2
fi
name=$1
build_dir=$2
manifest=$3
if [[ ! "$name" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ || ! -d "$build_dir" || ! -f "$manifest" ]]; then
  printf 'Use a lowercase app name, an existing build directory and a manifest file.\n' >&2
  exit 2
fi
# Resolve against the caller's directory before moving to the repo root.
build_dir=$(realpath "$build_dir")
manifest=$(realpath "$manifest")
cd "$(dirname "$0")/.."

# Tag from the build directory's own repository, which may not be this one.
if tag=$(git -C "$build_dir" rev-parse --short HEAD 2>/dev/null); then
  if [[ -n "$(git -C "$build_dir" status --porcelain -- .)" ]]; then
    tag="$tag-dirty-$(date +%s)"
  fi
else
  tag="build-$(date +%s)"
fi
# Zot on firefly-pi, tailnet only (nix/zot.nix).
registry=firefly-pi.tail868a2f.ts.net:5443
image="$registry/firefly/$name:$tag"
docker build --platform linux/arm64 -t "$image" "$build_dir"
architecture=$(docker image inspect -f '{{.Architecture}}' "$image")
if [[ "$architecture" != arm64 ]]; then
  printf 'Refusing to ship %s: expected arm64, got %s.\n' "$image" "$architecture" >&2
  exit 1
fi

# Sends only the layers the registry lacks.
docker push "$image"

ssh_options=(-o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=5 -o ServerAliveCountMax=3)
sed "s|IMAGE|$image|g" "$manifest" | ssh "${ssh_options[@]}" firefly-pi sudo k3s kubectl apply -f -
ssh "${ssh_options[@]}" firefly-pi sudo k3s kubectl rollout status "deploy/$name" --timeout=120s

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");

test("private Wi-Fi identities and images are ignored by Git", () => {
  for (const path of [".private/wifi-image.agekey", ".private/firefly-wifi.img.zst", "nix/test.img", "nix/test.agekey"]) {
    const result = spawnSync("git", ["check-ignore", "--no-index", "--quiet", path], { cwd: root });
    assert.equal(result.status, 0, `${path} must be ignored`);
  }
});

function runScript(script, args = [], environment = {}, cwd = root) {
  const directory = mkdtempSync(join(tmpdir(), "firefly-deploy-"));
  const log = join(directory, "commands");
  const remoteHome = join(directory, "remote");
  mkdirSync(join(remoteHome, "nix"), { recursive: true });
  writeFileSync(join(remoteHome, "nix", "wifi.nix"), "old credential fixture");
  mkdirSync(join(directory, "bin"));
  for (const command of ["docker", "ssh", "git", "sleep", "tar"]) {
    writeFileSync(join(directory, "bin", command), `#!/usr/bin/env bash
printf '%s %s\\n' '${command}' "$*" >> "$COMMAND_LOG"
case '${command}' in
  tar) exec /usr/bin/tar "$@" ;;
  git)
    if [[ "$1" == -C ]]; then
      if [[ "\${NO_REPO:-0}" == 1 ]]; then echo "fatal: not a git repository" >&2; exit 128; fi
      shift 2
    fi
    case "$1" in
      rev-parse) echo abc1234 ;;
      status) printf '%s' "\${DIRTY:-}" ;;
      ls-files) printf 'nix/flake.nix\\0nix/pi.nix\\0' ;;
    esac ;;
  docker)
    case "$1" in
      image) echo "\${ARCH:-arm64}" ;;
      push) exit "\${PUSH_STATUS:-0}" ;;
    esac ;;
  ssh)
    if [[ "\${REMOTE_COPY:-0}" == 1 && "$*" == *tar*-x* ]]; then
      HOME="$REMOTE_HOME" /bin/bash -c "\${@: -1}"
      exit $?
    fi
    if [[ "$*" == *kubectl*apply* ]]; then cat >> "$COMMAND_LOG"; else cat >/dev/null; fi
    if [[ "$*" == *systemd-run* ]]; then exit "\${START_STATUS:-0}"; fi
    if [[ "$*" == *systemctl*show* ]]; then
      if [[ "\${POLL_FAILURE:-0}" == 1 && ! -f "$COMMAND_LOG.poll" ]]; then touch "$COMMAND_LOG.poll"; exit 255; fi
      printf '%s\\n' "\${SWITCH_STATUS:-0}"
    fi
    ;;
esac
`, { mode: 0o755 });
  }
  try {
    const result = spawnSync("bash", [join(root, script), ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...environment, PATH: `${directory}/bin:${process.env.PATH}`, COMMAND_LOG: log, REMOTE_HOME: remoteHome },
      timeout: 10000,
    });
    const backups = readdirSync(remoteHome).filter(name => name.startsWith("nix.previous-"));
    return { ...result, remoteFiles: readdirSync(join(remoteHome, "nix")), backups, backupContent: backups.length ? readFileSync(join(remoteHome, backups[0], "wifi.nix"), "utf8") : null, log: (() => { try { return readFileSync(log, "utf8"); } catch { return ""; } })() };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("ship requires three arguments before running commands", () => {
  const result = runScript("deploy/ship.sh");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Usage:/);
  assert.equal(result.log, "");
});

const registry = "firefly-pi.tail868a2f.ts.net:5443";

test("ship builds arm64, pushes to the registry, substitutes the image and rolls out once", () => {
  const result = runScript("deploy/ship.sh", ["landing", "frontend", "deploy/landing.yaml"]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.log.includes(`docker build --platform linux/arm64 -t ${registry}/firefly/landing:abc1234 `), result.log);
  assert.ok(result.log.includes(`docker push ${registry}/firefly/landing:abc1234\n`), result.log);
  assert.doesNotMatch(result.log, /images import|docker save/);
  assert.match(result.log, /sudo k3s kubectl apply -f -/);
  assert.ok(result.log.includes(`image: ${registry}/firefly/landing:abc1234\n`), result.log);
  assert.doesNotMatch(result.log, /image: IMAGE/);
  assert.doesNotMatch(result.log, /rollout restart/);
  assert.match(result.log, /sudo k3s kubectl rollout status deploy\/landing --timeout=120s/);
});

test("landing pulls from the registry and stays on the control node", () => {
  const manifest = readFileSync(join(root, "deploy/landing.yaml"), "utf8");
  assert.match(manifest, /imagePullPolicy: IfNotPresent/);
  assert.match(manifest, /\n {6}nodeSelector:\n {8}role: control\n/);
});

test("ship resolves relative paths against the caller's directory", () => {
  const app = mkdtempSync(join(tmpdir(), "firefly-app-"));
  try {
    writeFileSync(join(app, "k8s.yaml"), "image: IMAGE\n");
    const result = runScript("deploy/ship.sh", ["myapp", ".", "k8s.yaml"], {}, app);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.log.includes(`${registry}/firefly/myapp:abc1234 /`) && result.log.includes(`${basename(app)}\n`), result.log);
    assert.ok(result.log.includes(`image: ${registry}/firefly/myapp:abc1234`), result.log);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("ship takes the tag and dirty state from the build directory's own repository", () => {
  const result = runScript("deploy/ship.sh", ["landing", "frontend", "deploy/landing.yaml"], { DIRTY: " M page.tsx" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.log, /git -C \S*\/frontend rev-parse --short HEAD/);
  assert.match(result.log, /git -C \S*\/frontend status --porcelain -- \./);
  assert.match(result.log, /firefly\/landing:abc1234-dirty-\d+/);
});

test("ship falls back to a timestamp tag when the build directory is not a Git repository", () => {
  const result = runScript("deploy/ship.sh", ["landing", "frontend", "deploy/landing.yaml"], { NO_REPO: "1" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.log, /docker build --platform linux\/arm64 -t \S+:5443\/firefly\/landing:build-\d+ \S*\/frontend$/m);
  assert.doesNotMatch(result.stderr, /fatal/);
});

test("ship refuses a wrong architecture before SSH", () => {
  const result = runScript("deploy/ship.sh", ["landing", "frontend", "deploy/landing.yaml"], { ARCH: "amd64" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /expected arm64/);
  assert.doesNotMatch(result.log, /ssh /);
});

test("ship tags a dirty build and stops if the push fails", () => {
  const result = runScript("deploy/ship.sh", ["landing", "frontend", "deploy/landing.yaml"], { DIRTY: " M frontend/app/page.tsx", PUSH_STATUS: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.log, /firefly\/landing:abc1234-dirty-\d+/);
  assert.doesNotMatch(result.log, /kubectl apply/);
});

test("Nix deployment survives a lost SSH launch response and checks the service result", () => {
  const result = runScript("nix/deploy.sh", [], { START_STATUS: "255", POLL_FAILURE: "1" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.log, /git ls-files/);
  assert.match(result.log, /systemd-run/);
  assert.match(result.log, /--setenv=PATH=\/run\/current-system\/sw\/bin/);
  assert.match(result.log, /systemctl show/);
  assert.equal((result.log.match(/ssh .*systemctl show/g) || []).length, 2);
  assert.doesNotMatch(result.log, /--pipe|rm -rf/);
});

test("Nix deployment targets the named host", () => {
  const result = runScript("nix/deploy.sh", ["firefly-pi-3"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.log, /ssh .*firefly-pi-3 .*systemd-run/);
  assert.match(result.log, /nix#firefly-pi-3/);
});

test("Nix deployment defaults to the control plane and refuses unknown hosts", () => {
  const result = runScript("nix/deploy.sh", []);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.log, /nix#firefly-pi(\s|$)/m);
  for (const args of [["firefly-pi-image"], ["firefly-pi-6"], ["firefly-pi", "extra"]]) {
    const refused = runScript("nix/deploy.sh", args);
    assert.equal(refused.status, 2);
    assert.doesNotMatch(refused.log, /ssh /);
  }
});

test("Nix deployment returns a failed switch's exit code", () => {
  const result = runScript("nix/deploy.sh", [], { SWITCH_STATUS: "1" });
  assert.equal(result.status, 1, result.stderr);
});

test("Nix deployment keeps stale plaintext out of the flake and preserves the old directory", () => {
  const result = runScript("nix/deploy.sh", [], { REMOTE_COPY: "1" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.remoteFiles.sort(), ["flake.nix", "pi.nix"]);
  assert.equal(result.backups.length, 1);
  assert.equal(result.backupContent, "old credential fixture");
  assert.match(result.log, /tar --no-xattrs -c/);
});

const manifest = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');

test('the dashboard is reachable only through Tailscale Serve', () => {
  const dashboard = manifest('./dashboard.yaml');
  assert.doesNotMatch(dashboard, /kind: (Service|Ingress)\n/);
  assert.match(dashboard, /hostNetwork: true/);
  const packageFile = JSON.parse(manifest('../dashboard/package.json'));
  assert.match(packageFile.scripts.start, /--hostname 127\.0\.0\.1 --port 3100$/);
  assert.match(manifest('../dashboard/Dockerfile'), /CMD \["npx", "next", "start", "-H", "127\.0\.0\.1", "-p", "3100"\]/);
  assert.doesNotMatch(manifest('./monitoring.yaml'), /kind: Ingress\n/);
});

test('monitoring roles only read, and never Secrets or nodes/proxy', () => {
  const roles = manifest('./monitoring.yaml').split(/^---$/m).filter((part) => /^kind: (Cluster)?Role$/m.test(part)).join('');
  const lists = (key) => [...roles.matchAll(new RegExp(`^\\s*(?:- )?${key}: \\[(.*)\\]$`, 'gm'))].flatMap((match) => match[1].split(',').map((item) => item.trim()));
  const verbs = lists('verbs');
  const resources = lists('resources');
  assert.ok(verbs.length > 0 && resources.length > 0);
  // A list written over several lines would slip past the checks below.
  assert.doesNotMatch(roles, /(verbs|resources):(?! \[.*\]$)/m);
  assert.deepEqual(verbs.filter((verb) => !['get', 'list', 'watch'].includes(verb)), []);
  assert.deepEqual(resources.filter((name) => /secret|proxy|exec|\*/.test(name)), []);
});

# Comparison

All figures below were measured on this machine. Nothing in the table is an estimate. Raw samples are in `results/benchmark.json`.

## Environment

| | Variant A | Variant B |
| --- | --- | --- |
| When | Before Docker was installed. Dockerd was not running. | After Docker 29.1.3 and Compose 2.40.3 were installed, with dockerd running. |
| OS | Ubuntu 24.04.5, kernel 6.12.113+, 4 CPUs, 16,387,328 kB RAM | Same machine |
| Node | v22.23.4, npm 10.9.9 | Same host Node. Containers use `node:22-bookworm-slim`. |
| Proxy | Caddy 2.11.9 on the host | Caddy 2.11.9 in a container |
| Browser | Chrome 157.0.8103.50 | Same |
| TLS | `NODE_TLS_REJECT_UNAUTHORIZED=0` for the HTTP checks. Chrome was launched with `--ignore-certificate-errors`. `skip_install_trust` is set, so the local CA is not in the system trust store. | Same |

Variant A memory at the start of that run: MemAvailable 3,403,476 kB. Variant B: MemAvailable 4,018,000 kB at the start of the container attempt, with the host dev servers stopped.

## Method

Readiness for both variants is the same nine URLs returning HTTP 200: each feature's shell page and both `remoteEntry.js` files, for feature1, feature2, and feature3. That is process-and-proxy readiness. A separate browser check (headless Chrome) confirmed each shell rendered its own catalog and cart remotes. The browser check is not included in the start clocks.

**Cold start.** Dev processes were not running. For A, `.caddy-data` and every worktree `node_modules/.vite` were deleted; `node_modules` stayed. For B, images were already local and volumes were deleted. The clock starts at the start command and stops at the first moment all nine URLs are 200. `npm ci` on the host is not part of A's clock. B's clock includes `npm ci --offline` into empty volumes.

**Warm restart.** Processes or containers were stopped and started again. A's Vite caches, Caddy data, and `node_modules` were kept. B's volumes and images were kept, so `npm ci` was skipped.

**HMR.** With all three features up, a headless Chrome page on `https://shell.feature1.localhost/` waited until `feature1`'s catalog remote showed a new `mark:` string written into that worktree's `apps/remote-a/src/mark.ts`. Three samples, 500 ms apart. `fullReload` was false for every successful sample. Feature2's copy of the file was not edited; its page still showed `mark:alpha`.

**RAM.** A is the median of three sums of RSS (KiB) for the pidfiles in `.run` and their child processes, one second apart. Shared libraries are counted once per process, so this is higher than unique memory. B is `docker stats --no-stream` memory summed across the ten `mfe-*` containers, three samples. The instruments are not the same, so the gap is not a precise ratio.

**Disk.** A is `du -sb` of the nine worktree `node_modules` directories, the worktree trees, `.caddy-data`, and the bare repos. B is `docker system df` after the cold start, plus `docker image ls` for the two images that the compose files use.

**Fourth feature.** `./scripts/mfe.sh add-feature feature4 4` was run and then removed. The step list and the elapsed time are from that run. It installs host dependencies and regenerates env, Caddy, and compose. It does not start servers.

## Results

| | Variant A | Variant B |
| --- | --- | --- |
| Cold start | 2,354 ms | 6,739 ms |
| Warm restart | 1,918 ms | 3,750 ms |
| Image pull (not in the cold clock) | none | 3,500 ms |
| HMR, median of 3 | 33 ms (27, 34, 33) | 99 ms (107, 82, 99) |
| HMR full page reload | no | no |
| RAM, median | 1,921,288 KiB RSS summed (1,876.3 MiB), 37 processes | 762.13 MiB docker-stats sum (858.28, 762.13, 724.64) |
| Disk, dependencies | 697,921,965 bytes in 9 `node_modules` (665.6 MiB) | volumes 697.9 MB (9 `node_modules` volumes plus Caddy data and config) |
| Disk, runtime / images | Caddy data 16,881 bytes | images 445.6 MB total; `node:22-bookworm-slim` 329 MB, `caddy:2.11.9` 92 MB; container writable layer 24.41 MB |
| Disk, source | worktrees excluding `node_modules`: 1,573,713 bytes. Bare repos: 140,039 bytes. | same source bind-mounted; not copied into the image |
| Add a 4th feature | 1 command, 6 steps, 2,929 ms | same command and files; no separate measurement of `b start feature4` |

The host npm cache used by the offline container install was 200 MB (`npm config get cache`). Template `node_modules` used to seed the bare repos were another 225,427,862 bytes and are not part of the running worktrees.

### What the fourth feature touched

The script printed these steps:

1. edit `workspace.config.json`
2. create git branch `feature/feature4`
3. add git worktree `.worktrees/feature4`
4. checkout submodules in the worktree
5. `npm ci` in each app
6. regenerate env, Caddyfile, and compose

New generated file: `generated/compose/feature4.yml`. The config and both Caddyfiles were rewritten. The worktree, not counting `node_modules`, had 91 files. Feature4 was removed afterward, including its compose file.

## What failed before those B numbers

Two problems kept the first container attempts from ever returning HTTP 200. They are not folded into the 6,739 ms.

- Nine parallel `npm ci` runs inside the containers, fetching `registry.npmjs.org`, exited with `ETIMEDOUT` (`Exit handler never called`). A 600,000 ms wait stayed on HTTP 502. The compose command is now `npm ci --offline` against the host npm cache that `scripts/setup.sh` already filled. One offline install into a fresh volume completed in 937 ms when tried on its own.
- `iptables-legacy` had `FORWARD` policy `DROP`. Container-to-container dials timed out, so Caddy logged `dial tcp 172.18.0.x:port: i/o timeout`, while `curl` to the published host port returned 200. `sudo iptables-legacy -P FORWARD ACCEPT` made the network aliases reachable. That is a host firewall change, not a file in this repo. Docker's own nftables rules were present; the legacy policy was what dropped the bridge traffic.

Polling is on for B regardless: `WATCH_POLLING=1` and `WATCH_POLL_INTERVAL=200`, plus `CHOKIDAR_USEPOLLING=1`. Native Linux bind mounts usually deliver inotify. Docker Desktop on macOS and Windows does not. The same compose file uses polling so it behaves in both places. The HMR samples landed under the 200 ms interval (82–107 ms), so the floor is not a hard 200 ms wait on every edit.

## Recommendation

Use variant A for day-to-day work when the laptop already has the Node version the apps need. On this machine it was ready in about 2 seconds cold and under 2 seconds warm, and a remote edit showed up in the shell in about 30 ms without a full reload. The operational cost is nine copies of `node_modules` (666 MiB here) and one Caddy process that must be allowed to bind 443.

Use variant B when the point of the environment is the toolchain rather than the edit loop: a pinned Node image, or a Docker Desktop machine where inotify does not cross the bind mount. It was slower here (6.7 s cold, 3.8 s warm, ~100 ms HMR), and it did not answer until two host issues were fixed: registry timeouts inside the containers, and a DROP policy on the legacy FORWARD chain. The volume `node_modules` plus the node and Caddy images are extra disk on top of whatever the host already has. Docker's memory reading was lower than A's summed RSS, but the two readings are not comparable enough to call B the lighter option.

The port map, domains, and env files are generated from `workspace.config.json` for both. Picking A does not throw the compose files away, and adding a fourth feature is the same command either way.

## Round 2: different Node versions

Shell `.node-version` is `18.20.8`, remote-a is `20.20.2`, remote-b is `22.23.4` (this host's Node). The same strings are the `node` field on each app in `workspace.config.json`. Vite 7 and `@module-federation/vite` from 1.16.5 up refuse Node 18, so every app uses Vite 5.4.21 and `@module-federation/vite` 1.16.4. A small Vite plugin serves the full React refresh runtime, because that plugin's `/@react-refresh` proxy does not export `getRefreshReg` and the widget module would not evaluate.

macOS was not measured. This host is Linux.

### Detection and installing a version

| Check | Result |
| --- | --- |
| `check-node.mjs --running` on the shell with system Node 22.23.4 | exit 1 in 47 ms: `running Node 22.23.4, .node-version requires 18.20.8` |
| `mise install node@18.20.8` | 1,380 ms |
| `mise install node@20.20.2` | 1,441 ms |
| `mise install node@22.23.4` | 1,821 ms |
| `mise exec node@<version> -- node -v` after install | 37 ms, 35 ms, 33 ms |
| `docker pull` of the three pinned `bookworm-slim` images, one after another | 7,494 ms for the whole command |

`engine-strict` is not the gate. On the correct Node 18 it also rejects transitive `undici@7`, which asks for Node 20, so a good install fails. The start scripts call `check-node.mjs` instead.

### Same metrics, mixed Node

Readiness is still the nine HTTPS URLs at 200. Cold start deletes Vite caches (A2) or volumes (B, C, hybrid) and does not include image pull or `mise install`. Warm start keeps them. RAM for A2 is summed RSS. RAM for containers is one `docker stats` sample.

| | A system Node | A2 mise | B per worktree | C one Compose project | Hybrid |
| --- | --- | --- | --- | --- | --- |
| Cold start | not run: version check exits | 2,210 ms | 7,251 ms | 6,635 ms | 4,626 ms |
| Warm restart | not run | 1,450 ms | 2,049 ms | 2,015 ms | 1,926 ms |
| HMR in the shell | not run | not measured | not measured | not measured | not measured |
| RAM | not run | 1,545,524 KiB RSS (1,509.3 MiB), 37 processes | 574.77 MiB docker stats, 10 containers | 611.21 MiB docker stats, 10 containers | 321.34 MiB docker (6 containers) plus 600,704 KiB host RSS for remote-b and Caddy |
| Disk | host `node_modules` still present | 900,062,325 bytes worktree `node_modules`; mise Node trees 154,001,127 + 160,078,146 + 196,456,783 bytes | volumes 724.3 MB; images in `docker system df` 1.333 GB | same image and volume report after C's cold start | subset of those images; the six hybrid volumes were not passed through `docker system df` again |
| Add a 4th feature | | 3,159 ms, same 6 steps, `npm ci` via mise | same command | same command | same command |

Pinned image sizes from `docker image ls`: Node 18.20.8 282 MB, Node 20.20.2 293 MB, Node 22.23.4 329 MB, Caddy 2.11.9 92 MB. An older `node:22-bookworm-slim` (329 MB) is still on disk from round 1 and is inside the 1.333 GB total.

HMR: on A2 and on B, the remote's Vite logged `hmr update /src/Widget.tsx`, and the shell page did not show the new `mark:` within 15 seconds. C and hybrid run that same app code, so they were not timed again. Round 1's HMR numbers were on Vite 7 and `@module-federation/vite` 1.25.1, which this Node 18 shell cannot install.

Hybrid was checked in Chrome: feature 1's shell showed both remotes, with remote-b on the host Node and the shell and remote-a in containers.

### How a tool would drive each one

| Runtime | Start/stop | Status and health | Logs | Wrong Node | Cross-platform |
| --- | --- | --- | --- | --- | --- |
| A | process spawn, then the version check aborts | HTTP only, nothing stays up | one line on stderr | 47 ms, exit 1 | the check is portable; one system Node cannot match three pins |
| A2 | `mise exec node@<version> -- npm run dev`, pid file | pid plus HTTP. `status` prints the version mise actually ran | a log file per app | `mise exec` runs the check inside the selected Node | mise exists for macOS and Linux. Not measured on macOS |
| B | `docker compose` once per worktree, plus the edge project | `docker compose ps --format json` per project, then HTTP | `docker compose logs` per project | the image tag is the version | Docker on both OSes. macOS still needs the polling watcher already in the file. Not measured on macOS |
| C | one `docker compose -p mfe up -d [service]` | one JSON `ps` for every app | one log stream, filter by service | same as B | same as B, with one project instead of four |
| Hybrid | host pid for a match, Compose service otherwise | two queries | two places | host side uses the check; container side uses the image | the tool has to know which side an app is on. Not measured on macOS |

### Rank for a team whose submodules drift across Node versions

1. **A2, with the control app as the supervisor.** A new Node version is a line in `.node-version` and `mise install` (1.4–1.8 s measured above). Cold start stayed 2.2 s. The tool can spawn, kill, tail, and health-check without Docker. The cost is that the tool owns the process table, and cross-remote HMR did not come through on the Node 18-compatible plugin.
2. **C, if the machines should not install Node.** One Compose project is the easiest API: service name, JSON status, one log stream. Cold start was 6.6 s. Images are shared across worktrees.
3. **B** is C split into a Compose project per feature. Same images, more commands. No gain once the image is chosen per app.
4. **Hybrid** was the fastest container cold start (4.6 s) because remote-b stayed on the host, and it is the worst thing to wrap: two runtimes, and the split moves every time someone bumps a pin.
5. **A** stops at the version check. Keep it only as that check.

Nix, devbox, devenv, Dev Containers, and process-compose/overmind/mprocs were not measured. The first three are another toolchain manager. Dev Containers would launch C or B. A process supervisor would sit between the tool and `mise exec` or Compose without selecting Node. The tool is that supervisor.

## The control app, not built yet

Build a CLI first, in TypeScript, in this repo, importing `scripts/lib/plan.mjs`. Do not start with Ink, Bubble Tea, or Tauri. The work is process and container control, and a TUI can call the same commands later. A second language would fork the port and Node rules that already live in the generator.

Commands:

- `mfe worktree add <name> <index>` and `mfe worktree remove <name>` wrap the existing add and remove scripts.
- `mfe start|stop|restart [feature] [app]` calls A2 (`mise exec`) or C (`docker compose up -d <service>`), chosen by a flag or config, not by a second copy of the port math.
- `mfe status` prints pid or container state, the Node version that is actually running, and HTTP status for the shell and each `remoteEntry.js`.
- `mfe logs [feature] [app]` tails the pid log or `docker compose logs`.
- `mfe urls` prints the https domains from the plan.
- `mfe doctor` runs `check-node.mjs --agree` and, for A2, `mise exec node@<version> -- node -v` in each app.

The CLI reads and writes only `workspace.config.json`, then runs the generator. It does not invent ports. A2 is the default runtime. C is the other one it should know how to drive, for a machine without mise. Hybrid is not a mode.

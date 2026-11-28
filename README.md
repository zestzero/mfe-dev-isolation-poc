# Local feature environments for a micro-frontend workspace

This repo is a small stand-in for a meta repository that pulls in a shell and two remote micro-frontends as git submodules. It runs three feature checkouts at once, each in its own git worktree, and compares two ways to serve them:

- **Variant A** runs a Node dev server per app and one Caddy process on the host.
- **Variant B** runs one Docker Compose project per worktree, with a shared Caddy container.

Both use the same `workspace.config.json`, the same port blocks, and the same `*.localhost` domains. Remote entry URLs are written into each shell's `.env.local`. They are not hardcoded in the apps.

Vite is the bundler because the thing being compared is the dev-server footprint (ports, the TLS proxy, file watching in containers), not compile speed. Rspack's Module Federation runtime is a better production match for a Webpack host; the same generator and port map would apply, with a different dev command.

## Layout

| Path | Role |
| --- | --- |
| `templates/shell`, `templates/remote-a`, `templates/remote-b` | Seed trees. In a real org these are the three GitHub repositories. |
| `.git-remotes/*.git` | Local bare repos created by setup. Not committed. |
| `apps/*` | Submodule gitlinks. `.gitmodules` uses example GitHub URLs. |
| `.worktrees/featureN` | Git worktree of this meta repo on `feature/featureN`, with its own submodule checkouts. This is what each feature runs. |
| `workspace.config.json` | Only source of truth for indexes, offsets, and domains. |
| `scripts/lib/plan.mjs` | Port and domain math shared by both variants. |
| `generated/` | Caddyfiles and per-feature compose, produced by the generator. |
| `variant-b/docker-compose.edge.yml` | Shared Caddy container. Routes stay in the generated Caddyfile. |

`scripts/setup.sh` recreates the bare repos with a fixed author and date (`mfe-poc`, `2026-01-01T00:00:00Z`) so the gitlink SHAs match after a fresh clone. It then points the local submodule URL at those bare repos without changing the GitHub URLs in `.gitmodules`. On a real team those URLs would be `git@github.com:your-org/mfe-shell.git` and the siblings, and you would not run the seed step.

## Ports and domains

`port = 4000 + featureIndex * 100 + offset`

Offsets are shell `0`, remote-a `1`, remote-b `2`. Feature indexes start at 1.

| Feature | Shell | Remote A | Remote B |
| --- | --- | --- | --- |
| feature1 | 4100 | 4101 | 4102 |
| feature2 | 4200 | 4201 | 4202 |
| feature3 | 4300 | 4301 | 4302 |

Domains are `<app>.<feature>.localhost`, for example `https://shell.feature1.localhost` and `https://remote-a.feature1.localhost/remoteEntry.js`. `*.localhost` resolves to 127.0.0.1, so nothing is written to `/etc/hosts`.

Caddy terminates TLS with its internal CA (`tls internal`) and proxies to the dev servers. The root is not installed into the system trust store (`skip_install_trust`). Browsers will warn until you trust `.caddy-data/caddy/pki/authorities/local/root.crt` (or run `caddy trust` against that CA). The verify script checks status codes without requiring that trust.

### Other domain suffixes

`*.local` is mDNS (Bonjour/Avahi). It is a poor fit for a pile of generated names: resolution can be slow, and it collides with machines advertising themselves on the network. A custom suffix such as `shell.feature1.mfe.test` needs a resolver. dnsmasq can do that with `address=/mfe.test/127.0.0.1`. This POC stays on `*.localhost` so a laptop with no extra resolver still works.

## Run variant A

Requirements: Node 22, git, and `curl`. Setup downloads Caddy 2.11.9 into `bin/` (gitignored) and grants it `cap_net_bind_service` so it can listen on 443 without root.

```bash
npm install
npm install --prefix templates/shell
npm install --prefix templates/remote-a
npm install --prefix templates/remote-b
./scripts/mfe.sh setup
./scripts/mfe.sh a start all
./scripts/mfe.sh verify
./scripts/mfe.sh a status
./scripts/mfe.sh a stop all
```

`verify` with no arguments checks features 1 and 2: HTTP 200 on each shell page and both `remoteEntry.js` URLs, then a headless Chrome load that waits until each shell shows its own catalog and cart remotes. Pass feature names to check a different set. `--http-only` skips the browser.

Start one feature with `./scripts/mfe.sh a start feature2`.

## Run variant B

Requirements: Docker Compose v2. Variant A and variant B both bind host ports 80 and 443, so stop one before starting the other.

```bash
./scripts/mfe.sh a stop all
./scripts/mfe.sh b start all
./scripts/mfe.sh verify
./scripts/mfe.sh b stop all
```

`b down all` also deletes the node_modules volumes.

Each feature project bind-mounts the worktree app directory and stores `node_modules` in a named volume, so a host install does not hide the container's modules. The container runs `npm ci --offline` when `node_modules/.bin/vite` is missing, reading the host npm cache (`NPM_CACHE`, default `npm config get cache`), then `npm run dev`. `scripts/mfe.sh setup` fills that cache. An online `npm ci` inside the containers was tried and is not what the measured run used: parallel fetches from `registry.npmjs.org` timed out. See `COMPARISON.md`.

Compose sets `WATCH_POLLING=1` and `WATCH_POLL_INTERVAL=200`. A native Linux bind mount usually delivers inotify, so polling is not required there. Docker Desktop on macOS and Windows does not, and the same compose file has to work in both places. Polling is what keeps hot reload alive on Desktop.

The dev servers listen on `0.0.0.0`. A container that binds only to localhost is not reachable from the proxy.

On this machine, `iptables-legacy` had `FORWARD` policy `DROP`, and Caddy could not dial the other containers until that policy was `ACCEPT`. Published host ports still answered. If Caddy returns 502 while `curl` to the mapped port returns 200, check the legacy FORWARD chain.

## Add a fourth feature

```bash
./scripts/mfe.sh add-feature feature4 4
./scripts/mfe.sh a start feature4
```

That edits `workspace.config.json`, creates `feature/feature4` and `.worktrees/feature4`, checks out the submodules, installs dependencies, and regenerates env files, the Caddyfile, and `generated/compose/feature4.yml`. Ports are 4400, 4401, and 4402. Remove it with `./scripts/mfe.sh remove-feature feature4`.

## Tests and benchmark

```bash
npm test
./scripts/mfe.sh bench
```

`npm test` checks the port formula and that the host Caddyfile, the docker Caddyfile, and compose are three views of one plan. The benchmark writes `results/benchmark.json`. See `COMPARISON.md` for the last run.

## Node versions

Each app repo has a `.node-version` file: shell `18.20.8`, remote-a `20.20.2`, remote-b `22.23.4`. The same value is the `node` field in `workspace.config.json`. Start scripts refuse a process whose `node -v` does not match. The apps use Vite 5.4.21 and `@module-federation/vite` 1.16.4 because current Vite 7 and newer federation releases do not install on Node 18.

When the apps share one Node, the round-1 recommendation stands. When the pins drift, use A2 (mise) as the daily runtime and keep the single Compose project as the no-toolchain alternative. The control app that would drive either one is specified in `COMPARISON.md` and is not built yet.

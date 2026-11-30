# Plan

Compare two ways to run three isolated feature environments of one shell and two Module Federation remotes. The sample is a meta repo whose apps are git submodules, checked out per feature in git worktrees.

## Why Vite, not Rspack

Rspack's Module Federation runtime is the closer match for a Webpack-era production host, and it compiles faster. This POC is about local orchestration: worktrees, a fixed port block, a TLS proxy, and containers. Those costs show up in the dev server people actually leave running (allowed hosts, HMR through the proxy, file watching on bind mounts). One bundler keeps the comparison on that axis. The same config, port map, and generator work if a real app uses Rspack; only the dev command changes.

## What is shared

- `workspace.config.json` is the only source of truth for feature indexes, app offsets, and the domain suffix.
- `scripts/lib/plan.mjs` turns that file into ports, domains, and env vars. Variant A, variant B, verify, and the benchmark all call it. Nothing else computes `4000 + index * 100 + offset`.
- `scripts/generate.mjs` writes the shell and remote `.env.local` files, the host `Caddyfile`, the docker `Caddyfile`, and one compose file per feature.
- The Vite apps read ports and remote entry URLs from that env. The shell throws if a remote URL is missing. URLs are not hardcoded.

## Layout

- `templates/shell`, `templates/remote-a`, `templates/remote-b` are the seed trees for three local bare repos. They stand in for three GitHub repositories.
- `.git-remotes/*.git` are those bare repos, created by `scripts/setup.sh` and not committed.
- `apps/*` are submodule gitlinks. `.gitmodules` stores example GitHub URLs. Local git config (not committed) points the same submodules at the bare repos. Setup on a fresh clone recreates the bare repos with a fixed author, email, and date so the gitlink SHAs match.
- `.worktrees/featureN` is a git worktree of this meta repo on `feature/featureN`, with its own submodule working trees. Not committed. This is the checkout each feature runs.
- `generated/` is the generator output that is safe to read and commit (Caddyfiles and compose). `.env.local` is written only into the worktrees and is gitignored.
- `variant-b/docker-compose.edge.yml` is the shared Caddy container. The generator writes it so the image tag stays in `workspace.config.json`. Per-feature routes stay in the generated Caddyfile, not in this compose file.

## Variant A

Host Caddy (`tls internal`, ports `httpPort` 8080 and `httpsPort` 8443) reverse-proxies `https://<app>.<feature>.localhost:8443` to `127.0.0.1:<port>`. Each app is `npm run dev` in that worktree. `scripts/variant-a.sh` starts, stops, and reports status. Pid files and logs live in `.run/`.

## Variant B

One compose project per worktree, plus the shared edge project. Source is bind-mounted. `node_modules` is a named volume so a host install (or a macOS `node_modules` of the wrong arch) does not hide the container's modules, and so the install survives a warm restart. The container runs `npm ci --offline` against the host npm cache, because a parallel online install from inside the containers timed out here. Compose sets `WATCH_POLLING=1` and `WATCH_POLL_INTERVAL=200`. Native Linux bind mounts usually deliver inotify; Docker Desktop on macOS and Windows does not. Polling is the switch that keeps one compose file working in both places. The same `.env.local` the host uses is passed in with `env_file`.

Both variants want host port 8443, so they are run one at a time, not stacked.

## Port and domain scheme

`port = basePort + featureIndex * portStride + offset` with `basePort = 4000`, `portStride = 100`, offsets shell `0`, remote-a `1`, remote-b `2`.

| Feature | Shell | Remote A | Remote B |
| --- | --- | --- | --- |
| feature1 | 4100 | 4101 | 4102 |
| feature2 | 4200 | 4201 | 4202 |
| feature3 | 4300 | 4301 | 4302 |

Domains are `<appId>.<feature>.localhost`, for example `shell.feature1.localhost`. Remote entries are `https://<domain>/remoteEntry.js`.

## Adding a fourth feature

One command appends a feature row, creates the worktree, checks out the submodules, installs dependencies, and regenerates env, Caddy, and compose. No proxy or compose file is written by hand. The benchmark counts the files that command actually changes.

## Out of scope

Kubernetes, a registry, production builds, auth, and running A and B at the same time.

## Measurement rules

Report only numbers this environment produced. If Docker, the local CA, or a browser check cannot run, write the files anyway and mark that cell as not measured with the reason. Do not estimate.

## Round 2: a different Node per submodule

The shell, remote-a, and remote-b no longer share a Node version. Each app repo carries a `.node-version` file (shell `18.20.8`, remote-a `20.20.2`, remote-b `22.23.4`). `package.json` `engines` records the same version. `engine-strict` was tried and is not the gate: on Node 18 it also rejects a transitive `undici` that asks for Node 20, so a correct shell install fails. `scripts/check-node.mjs` compares the running binary to `.node-version` and is what start scripts call.

`.node-version` is the pin that travels inside the submodule. mise, fnm, and asdf all read it, and nvm can. `engines` alone does not switch the binary. A Volta field would, but only for Volta. One file in the repo plus one field on the existing app entry is the whole addition. The generator turns `node` into `node:<version>-bookworm-slim`. There is no second config file.

Vite 7 and `@module-federation/vite` from 1.16.5 upward declare `engines.node` of `^20.19 || >=22.12`, so a Node 18 shell cannot install them. The sample therefore uses Vite 5.4.21 and `@module-federation/vite` 1.16.4, the last plugin release that still installs on Node 18, in every app. The Node binaries still differ. The federation runtime does not.

### What is still shared

Ports, domains, env files, and both Caddyfiles stay on the round-1 generator. New output is `generated/compose/all.yml`: every app across every feature in one Compose project, image chosen per app. Variant B's per-worktree files now use that same per-app image instead of a single Node 22 image.

### Variants

- **A.** System Node for every process. It cannot satisfy the pin. Start runs the version check and exits before Vite. Round-1 timings stay valid only for the old same-Node setup. This round measures the refusal, not a boot.
- **A2.** Host Caddy and host dev servers, each started with `mise exec node@<version>`. mise is the version manager because one binary installs the three versions and runs a command with an explicit version, which a controller can call without a shell hook.
- **B.** Same as round 1 (one Compose project per worktree, shared Caddy container, offline `npm ci`, polling), but each service's image comes from that app's `node` field.
- **C.** One Compose project for the proxy and every app. The Node 18 image is reused by every shell, 20 by every remote-a, 22 by every remote-b. Same ports and domains.
- **Hybrid.** Host Caddy. Apps whose `.node-version` equals `process.versions.node` run as host processes. The others are services from `all.yml` with published ports. Here that is remote-b on the host and shell plus remote-a in containers.

### Dropped

- **Nix, devbox, devenv.** They would pin the same versions without Docker, but neither Nix nor devbox is installed here, and installing a second toolchain manager beside mise is a larger host change than this comparison needs. Not measured. A team that already lives in Nix would point each submodule's `shell.nix` at the same version string.
- **Dev Containers.** `devcontainer up` would launch the same Compose project as C or B and add an IDE shim. That does not change cold start, HMR, or Node selection. A controller would talk to Compose, not to the Dev Containers CLI. Not measured.
- **process-compose, overmind, mprocs.** They supervise processes. They do not select Node. The control app described below is that supervisor, so a third one would sit between the tool and `mise exec` or `docker compose` without changing the runtime. Not measured.

### Driving this from a tool

The later control app is not built in this round. The ranking still asks whether a program can create and remove worktrees, start and stop one app, read health, logs, the Node version, and URLs, on Linux and macOS.

- A2: the tool spawns `mise exec`, stores the pid, tails a log file, and curls the URL. Portable wherever mise is. The tool owns the process table.
- C: one `docker compose` project. `ps --format json`, `logs`, and `up <service>` are the API. Portable wherever Docker is, including macOS, with the polling watcher already in the file.
- B: the same Docker API, repeated once per worktree.
- Hybrid: both of the above. A tool has to know which apps are processes and which are containers.
- A: the version check is a reliable error, and then there is nothing to run.

macOS itself is not measured. This host is Linux.

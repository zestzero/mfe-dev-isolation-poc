import assert from "node:assert/strict";
import test from "node:test";
import { envText, featurePlan, loadConfig, remoteEnvKey } from "./lib/plan.mjs";
import { renderAllCompose, renderCaddyfile, renderCompose } from "./lib/render.mjs";

test("port blocks and domains follow base 4000 + index * 100 + offset", () => {
  const config = loadConfig();
  const plan = featurePlan(config);
  const feature1 = plan.find((feature) => feature.name === "feature1");
  const feature2 = plan.find((feature) => feature.name === "feature2");
  const feature3 = plan.find((feature) => feature.name === "feature3");
  assert.equal(feature1.byId.shell.port, 4100);
  assert.equal(feature1.byId["remote-a"].port, 4101);
  assert.equal(feature1.byId["remote-b"].port, 4102);
  assert.equal(feature2.byId.shell.port, 4200);
  assert.equal(feature2.byId["remote-a"].port, 4201);
  assert.equal(feature3.byId["remote-b"].port, 4302);
  assert.equal(feature1.byId.shell.domain, "shell.feature1.localhost");
  assert.equal(
    feature1.byId["remote-a"].remoteEntryUrl,
    "https://remote-a.feature1.localhost:8443/remoteEntry.js",
  );
  assert.equal(feature1.byId.shell.node, "18.20.8");
  assert.equal(feature1.byId["remote-a"].node, "20.20.2");
  assert.equal(feature1.byId["remote-b"].node, "22.23.4");
  assert.equal(feature1.byId.shell.image, "node:18.20.8-bookworm-slim");
  assert.equal(remoteEnvKey("remote-b"), "VITE_REMOTE_B_URL");
});

test("shell env carries remote entry urls and remotes do not", () => {
  const plan = featurePlan(loadConfig());
  const feature2 = plan.find((feature) => feature.name === "feature2");
  const shellEnv = envText(loadConfig(), feature2, feature2.byId.shell);
  const remoteEnv = envText(loadConfig(), feature2, feature2.byId["remote-a"]);
  assert.match(
    shellEnv,
    /^VITE_REMOTE_A_URL=https:\/\/remote-a\.feature2\.localhost:8443\/remoteEntry\.js$/m,
  );
  assert.match(
    shellEnv,
    /^VITE_REMOTE_B_URL=https:\/\/remote-b\.feature2\.localhost:8443\/remoteEntry\.js$/m,
  );
  assert.equal(shellEnv.includes("http://127.0.0.1"), false);
  assert.equal(remoteEnv.includes("VITE_REMOTE_A_URL"), false);
  assert.match(remoteEnv, /^NODE_VERSION=20\.20\.2$/m);
  assert.match(remoteEnv, /^PORT=4201$/m);
  assert.match(remoteEnv, /^HMR_CLIENT_PORT=8443$/m);
  assert.match(remoteEnv, /^PUBLIC_ORIGIN=https:\/\/remote-a\.feature2\.localhost:8443$/m);
});

test("caddy and compose are two views of the same plan", () => {
  const config = loadConfig();
  const plan = featurePlan(config);
  const host = renderCaddyfile(config, plan, "host");
  const docker = renderCaddyfile(config, plan, "docker");
  assert.match(host, /^\thttp_port 8080$/m);
  assert.match(host, /^\thttps_port 8443$/m);
  assert.match(host, /shell\.feature1\.localhost \{/);
  assert.match(host, /reverse_proxy 127\.0\.0\.1:4100 \{/);
  assert.match(host, /header_up Host \{http\.request\.host\}/);
  assert.match(docker, /reverse_proxy remote-b\.feature3:4302 \{/);
  assert.equal(docker.includes("127.0.0.1"), false);
  const compose = renderCompose(config, plan[0], "/repo");
  assert.match(compose, /WATCH_POLLING: "1"/);
  assert.match(compose, /npm ci --offline/);
  assert.match(compose, /\$\{NPM_CACHE\}:\/root\/\.npm:ro/);
  assert.match(compose, /container_name: mfe-feature1-shell/);
  assert.match(compose, /aliases:\n\s+- shell\.feature1/);
  assert.match(compose, /\.\.\/\.\.\/\.worktrees\/feature1\/apps\/shell:\/src/);
  assert.match(compose, /image: node:18\.20\.8-bookworm-slim/);
  assert.match(compose, /image: node:20\.20\.2-bookworm-slim/);
  assert.match(compose, /image: node:22\.23\.4-bookworm-slim/);
  const all = renderAllCompose(config, plan, "/repo");
  assert.equal(all.match(/image: node:18\.20\.8-bookworm-slim/g).length, 3);
  assert.equal(all.match(/image: node:20\.20\.2-bookworm-slim/g).length, 3);
  assert.match(all, /^name: mfe$/m);
  assert.match(all, /- "8443:8443"/);
  assert.equal(all.includes("443:443"), false);
  assert.match(all, /container_name: mfe-feature3-remote-b/);
});

import fs from "node:fs";
import path from "node:path";

import { fileURLToPath } from "node:url";

export const REMOTE_ENTRY_FILE = "remoteEntry.js";

export function repoRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
}

export function loadConfig(root = repoRoot()) {
  const file = path.join(root, "workspace.config.json");
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  validateConfig(config);
  return config;
}

export function validateConfig(config) {
  if (!Number.isInteger(config.basePort) || config.basePort < 1) {
    throw new Error("workspace.config.json basePort must be a positive integer");
  }
  if (!Number.isInteger(config.portStride) || config.portStride < 10) {
    throw new Error("workspace.config.json portStride must be an integer >= 10");
  }
  for (const key of ["httpPort", "httpsPort"]) {
    if (!Number.isInteger(config[key]) || config[key] < 1 || config[key] > 65535) {
      throw new Error(`workspace.config.json ${key} must be an integer in 1..65535`);
    }
  }
  if (config.httpPort === config.httpsPort) {
    throw new Error("workspace.config.json httpPort and httpsPort must differ");
  }
  if (!config.domainSuffix || config.domainSuffix.includes(".")) {
    throw new Error("domainSuffix must be a single dns label such as localhost");
  }
  if (!Array.isArray(config.apps) || config.apps.length === 0) {
    throw new Error("workspace.config.json needs apps");
  }
  if (!Array.isArray(config.features) || config.features.length === 0) {
    throw new Error("workspace.config.json needs features");
  }
  const hosts = config.apps.filter((app) => app.role === "host");
  if (hosts.length !== 1) {
    throw new Error("workspace.config.json needs exactly one host app");
  }
  const offsets = new Set();
  const ids = new Set();
  for (const app of config.apps) {
    if (!/^[a-z][a-z0-9-]*$/.test(app.id)) {
      throw new Error(`app id ${app.id} must be a dns label`);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(app.federationName)) {
      throw new Error(`federationName ${app.federationName} must be an identifier`);
    }
    if (app.role !== "host" && app.role !== "remote") {
      throw new Error(`app ${app.id} role must be host or remote`);
    }
    if (!Number.isInteger(app.offset) || app.offset < 0 || app.offset >= config.portStride) {
      throw new Error(`app ${app.id} offset must be an integer in 0..portStride-1`);
    }
    if (offsets.has(app.offset)) throw new Error(`duplicate app offset ${app.offset}`);
    if (!/^\d+\.\d+\.\d+$/.test(app.node ?? "")) {
      throw new Error(`app ${app.id} needs node set to a full semver`);
    }
    if (ids.has(app.id)) throw new Error(`duplicate app id ${app.id}`);
    offsets.add(app.offset);
    ids.add(app.id);
  }
  const indexes = new Set();
  const names = new Set();
  for (const feature of config.features) {
    if (!/^[a-z][a-z0-9-]*$/.test(feature.name)) {
      throw new Error(`feature name ${feature.name} must be a dns label`);
    }
    if (!Number.isInteger(feature.index) || feature.index < 1) {
      throw new Error(`feature ${feature.name} index must be an integer >= 1`);
    }
    if (indexes.has(feature.index)) throw new Error(`duplicate feature index ${feature.index}`);
    if (names.has(feature.name)) throw new Error(`duplicate feature name ${feature.name}`);
    indexes.add(feature.index);
    names.add(feature.name);
  }
}

export function remoteEnvKey(appId) {
  return `VITE_${appId.toUpperCase().replaceAll("-", "_")}_URL`;
}

export function featurePlan(config) {
  const features = config.features.map((feature) => {
    const apps = config.apps.map((app) => {
      const port = config.basePort + feature.index * config.portStride + app.offset;
      const domain = `${app.id}.${feature.name}.${config.domainSuffix}`;
      const origin = `https://${domain}${config.httpsPort === 443 ? "" : `:${config.httpsPort}`}`;
      return {
        id: app.id,
        federationName: app.federationName,
        role: app.role,
        offset: app.offset,
        exposes: app.exposes ?? null,
        template: app.template,
        githubUrl: app.githubUrl,
        node: app.node,
        image: `node:${app.node}-bookworm-slim`,
        port,
        domain,
        origin,
        remoteEntryUrl: `${origin}/${REMOTE_ENTRY_FILE}`,
      };
    });
    const byId = Object.fromEntries(apps.map((app) => [app.id, app]));
    return {
      name: feature.name,
      index: feature.index,
      apps,
      byId,
      host: apps.find((app) => app.role === "host"),
      remotes: apps.filter((app) => app.role === "remote"),
    };
  });
  const ports = [
    config.httpPort,
    config.httpsPort,
    ...features.flatMap((feature) => feature.apps.map((app) => app.port)),
  ];
  if (new Set(ports).size !== ports.length) {
    throw new Error("port formula produced a collision; widen portStride or move httpPort/httpsPort");
  }
  return features;
}

export function envText(config, feature, app) {
  const lines = [
    `PORT=${app.port}`,
    "HOST=0.0.0.0",
    `PUBLIC_ORIGIN=${app.origin}`,
    `HMR_HOST=${app.domain}`,
    "HMR_PROTOCOL=wss",
    `HMR_CLIENT_PORT=${config.httpsPort}`,
    `VITE_FEATURE_NAME=${feature.name}`,
    `VITE_APP_ID=${app.id}`,
    `NODE_VERSION=${app.node}`,
  ];
  if (app.role === "host") {
    for (const remote of feature.remotes) {
      lines.push(`${remoteEnvKey(remote.id)}=${remote.remoteEntryUrl}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function worktreeDir(root, featureName) {
  return path.join(root, ".worktrees", featureName);
}

export function appDir(root, featureName, appId) {
  return path.join(worktreeDir(root, featureName), "apps", appId);
}

export function saveConfig(root, config) {
  validateConfig(config);
  featurePlan(config);
  const file = path.join(root, "workspace.config.json");
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

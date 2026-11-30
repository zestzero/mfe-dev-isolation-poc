import path from "node:path";

export function renderCaddyfile(config, plan, mode) {
  const lines = [
    "# Generated from workspace.config.json by scripts/generate.mjs. Do not edit.",
    "# The default localhost admin endpoint stays enabled so scripts can reload and stop Caddy.",
    "{",
    `\thttp_port ${config.httpPort}`,
    `\thttps_port ${config.httpsPort}`,
    "\tauto_https disable_redirects",
    "\tlocal_certs",
    "\tskip_install_trust",
    "}",
    "",
  ];
  for (const feature of plan) {
    for (const app of feature.apps) {
      const upstream =
        mode === "docker" ? `${app.id}.${feature.name}:${app.port}` : `127.0.0.1:${app.port}`;
      lines.push(`${app.domain} {`);
      lines.push("\ttls internal");
      lines.push(`\treverse_proxy ${upstream} {`);
      lines.push("\t\theader_up Host {http.request.host}");
      lines.push("\t}");
      lines.push("}");
      lines.push("");
    }
  }
  return lines.join("\n");
}

function composeVolumeName(appId) {
  return `${appId.replaceAll("-", "_")}_node_modules`;
}

export function renderCompose(config, feature, root) {
  const services = feature.apps
    .map((app) => {
      const source = path.relative(root, path.join(root, ".worktrees", feature.name, "apps", app.id));
      const fromCompose = path.posix.join("..", "..", source.split(path.sep).join("/"));
      const volume = composeVolumeName(app.id);
      return `  ${app.id}:
    image: ${app.image}
    init: true
    working_dir: /src
    command:
      - sh
      - -c
      - "if [ ! -x node_modules/.bin/vite ]; then npm ci --offline --no-audit --no-fund; fi && exec npm run dev"
    env_file:
      - ${fromCompose}/.env.local
    environment:
      WATCH_POLLING: "1"
      CHOKIDAR_USEPOLLING: "1"
      WATCH_POLL_INTERVAL: "200"
    volumes:
      - ${fromCompose}:/src
      - ${volume}:/src/node_modules
      - \${NPM_CACHE}:/root/.npm:ro
    ports:
      - "${app.port}:${app.port}"
    container_name: mfe-${feature.name}-${app.id}
    networks:
      mfe:
        aliases:
          - ${app.id}.${feature.name}`;
    })
    .join("\n");

  const volumes = feature.apps.map((app) => `  ${composeVolumeName(app.id)}:`).join("\n");

  return `# Generated from workspace.config.json by scripts/generate.mjs. Do not edit.
# Bind-mounted source, named volume for node_modules, polling watcher for Docker Desktop.
name: mfe-${feature.name}
services:
${services}
volumes:
${volumes}
networks:
  mfe:
    external: true
    name: mfe
`;
}

export function renderAllCompose(config, plan, root) {
  const services = [];
  const volumes = ["  caddy_data:", "  caddy_config:"];
  for (const feature of plan) {
    for (const app of feature.apps) {
      const source = path.relative(root, path.join(root, ".worktrees", feature.name, "apps", app.id));
      const fromCompose = path.posix.join("..", "..", source.split(path.sep).join("/"));
      const volume = `${feature.name}_${app.id.replaceAll("-", "_")}_node_modules`;
      const service = `${feature.name}-${app.id}`;
      volumes.push(`  ${volume}:`);
      services.push(`  ${service}:
    image: ${app.image}
    init: true
    working_dir: /src
    command:
      - sh
      - -c
      - "if [ ! -x node_modules/.bin/vite ]; then npm ci --offline --no-audit --no-fund; fi && exec npm run dev"
    env_file:
      - ${fromCompose}/.env.local
    environment:
      WATCH_POLLING: "1"
      CHOKIDAR_USEPOLLING: "1"
      WATCH_POLL_INTERVAL: "200"
    volumes:
      - ${fromCompose}:/src
      - ${volume}:/src/node_modules
      - \${NPM_CACHE}:/root/.npm:ro
    ports:
      - "${app.port}:${app.port}"
    container_name: mfe-${feature.name}-${app.id}
    networks:
      mfe:
        aliases:
          - ${app.id}.${feature.name}`);
    }
  }
  services.push(`  caddy:
    image: ${config.caddyImage}
    restart: unless-stopped
    ports:
      - "${config.httpPort}:${config.httpPort}"
      - "${config.httpsPort}:${config.httpsPort}"
    volumes:
      - ../Caddyfile.docker:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    networks:
      - mfe
    command:
      - caddy
      - run
      - --config
      - /etc/caddy/Caddyfile
      - --adapter
      - caddyfile`);
  return `# One Compose project for every feature. Images are per app Node version.
# Generated from workspace.config.json by scripts/generate.mjs. Do not edit.
name: mfe
services:
${services.join("\n")}
volumes:
${volumes.join("\n")}
networks:
  mfe:
    name: mfe
`;
}

export function renderEdgeCompose(config) {
  return `# Shared edge proxy for every feature compose project.
# Feature routes live in generated/Caddyfile.docker, not in this file.
name: mfe-edge
services:
  caddy:
    image: ${config.caddyImage}
    restart: unless-stopped
    ports:
      - "${config.httpPort}:${config.httpPort}"
      - "${config.httpsPort}:${config.httpsPort}"
    volumes:
      - ../generated/Caddyfile.docker:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    networks:
      - mfe
    command:
      - caddy
      - run
      - --config
      - /etc/caddy/Caddyfile
      - --adapter
      - caddyfile
networks:
  mfe:
    name: mfe
volumes:
  caddy_data:
  caddy_config:
`;
}

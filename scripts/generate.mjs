import fs from "node:fs";
import path from "node:path";
import {
  appDir,
  featurePlan,
  envText,
  loadConfig,
  repoRoot,
  worktreeDir,
} from "./lib/plan.mjs";
import { renderAllCompose, renderCaddyfile, renderCompose, renderEdgeCompose } from "./lib/render.mjs";

const root = repoRoot();
const config = loadConfig(root);
const plan = featurePlan(config);

function writeFile(file, contents) {
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === contents) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

function writeGenerated() {
  const generated = path.join(root, "generated");
  writeFile(path.join(generated, "Caddyfile"), renderCaddyfile(config, plan, "host"));
  writeFile(path.join(generated, "Caddyfile.docker"), renderCaddyfile(config, plan, "docker"));
  for (const feature of plan) {
    writeFile(
      path.join(generated, "compose", `${feature.name}.yml`),
      renderCompose(config, feature, root),
    );
    const checkout = worktreeDir(root, feature.name);
    if (!fs.existsSync(checkout)) continue;
    for (const app of feature.apps) {
      const dir = appDir(root, feature.name, app.id);
      if (!fs.existsSync(dir)) continue;
      writeFile(path.join(dir, ".env.local"), envText(config, feature, app));
    }
  }
  writeFile(path.join(generated, "compose", "all.yml"), renderAllCompose(config, plan, root));
  writeFile(path.join(root, "variant-b", "docker-compose.edge.yml"), renderEdgeCompose(config));
  const composeDir = path.join(generated, "compose");
  const keep = new Set([...plan.map((feature) => `${feature.name}.yml`), "all.yml"]);
  for (const name of fs.readdirSync(composeDir)) {
    if (!keep.has(name)) fs.unlinkSync(path.join(composeDir, name));
  }
}

function printApps() {
  for (const app of config.apps) {
    process.stdout.write(
      [app.id, app.template, app.githubUrl, app.federationName, app.role].join("\t") + "\n",
    );
  }
}

function listFeature(name) {
  const feature = plan.find((item) => item.name === name);
  if (!feature) {
    throw new Error(`unknown feature ${name}`);
  }
  for (const app of feature.apps) {
    process.stdout.write(
      [app.id, String(app.port), app.domain, app.origin, appDir(root, feature.name, app.id)].join(
        "\t",
      ) + "\n",
    );
  }
}

const args = process.argv.slice(2);
if (args[0] === "--print-apps") {
  printApps();
} else if (args[0] === "--list") {
  listFeature(args[1]);
} else if (args[0] === "--list-features") {
  for (const feature of plan) process.stdout.write(`${feature.name}\n`);
} else if (args[0] === "--get") {
  const key = args[1];
  if (!(key in config) || typeof config[key] === "object") {
    throw new Error(`no scalar config key ${key}`);
  }
  process.stdout.write(String(config[key]));
} else if (args.length === 0) {
  writeGenerated();
  const envCount = plan.reduce((total, feature) => {
    const dir = worktreeDir(root, feature.name);
    return total + (fs.existsSync(dir) ? feature.apps.length : 0);
  }, 0);
  console.log(
    `generated caddy, ${plan.length} compose files, ${envCount} env files`,
  );
} else {
  console.error("usage: generate.mjs [--print-apps | --list <feature> | --get <key>]");
  process.exit(1);
}

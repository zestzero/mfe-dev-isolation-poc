// Same reason as verify.mjs: the local Caddy CA is not in the system trust store.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appDir, featurePlan, loadConfig, repoRoot } from "./lib/plan.mjs";
import { diskBytes, sumMatchingDirs, treeRssKiB } from "./lib/measure.mjs";

const root = repoRoot();
const plan = featurePlan(loadConfig(root));
const onlyArg = process.argv.indexOf("--only");
const only = onlyArg === -1 ? "all" : process.argv[onlyArg + 1];
const result = {
  startedAt: new Date().toISOString(),
  only,
  environment: {},
  variantA: { measured: false },
  variantB: { measured: false },
  addFeature: { measured: false },
};

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} exited ${code}`));
    });
  });
}

function capture(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.on("error", (error) => resolve({ code: 1, stdout, stderr: `${stderr}${error.message}` }));
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("exit", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function tryText(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8", cwd: root }).trim();
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    return `not available (${message})`;
  }
}

function readPids() {
  const dir = path.join(root, ".run");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".pid"))
    .map((name) => Number(fs.readFileSync(path.join(dir, name), "utf8").trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
}

function median(values) {
  const numbers = values.filter((value) => typeof value === "number").sort((a, b) => a - b);
  if (numbers.length === 0) return null;
  return numbers[Math.floor(numbers.length / 2)];
}

function clearViteCaches() {
  const base = path.join(root, ".worktrees");
  if (!fs.existsSync(base)) return 0;
  let removed = 0;
  for (const feature of fs.readdirSync(base)) {
    const apps = path.join(base, feature, "apps");
    if (!fs.existsSync(apps)) continue;
    for (const app of fs.readdirSync(apps)) {
      const cache = path.join(apps, app, "node_modules", ".vite");
      if (fs.existsSync(cache)) {
        fs.rmSync(cache, { recursive: true, force: true });
        removed += 1;
      }
    }
  }
  return removed;
}

async function sampleRss() {
  const samples = [];
  for (let index = 0; index < 3; index += 1) {
    const measured = treeRssKiB(readPids());
    samples.push({ rssKiB: measured.rssKiB, pidCount: measured.pids.length });
    if (index < 2) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const medianKiB = median(samples.map((sample) => sample.rssKiB));
  return {
    samples,
    medianKiB,
    medianMiB: medianKiB == null ? null : Math.round((medianKiB / 1024) * 10) / 10,
  };
}

function listFiles(dir) {
  const found = [];
  function walk(current) {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(path.relative(root, full));
    }
  }
  walk(dir);
  return found;
}

async function measureHmr() {
  const puppeteer = await import("puppeteer-core");
  const markFile = path.join(appDir(root, "feature1", "remote-a"), "src", "mark.ts");
  const otherFile = path.join(appDir(root, "feature2", "remote-a"), "src", "mark.ts");
  const original = fs.readFileSync(markFile, "utf8");
  const otherBefore = fs.readFileSync(otherFile, "utf8");
  const browser = await puppeteer.default.launch({
    executablePath: process.env.CHROME_PATH || "/usr/local/bin/google-chrome",
    headless: true,
    ignoreHTTPSErrors: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--ignore-certificate-errors"],
  });
  const samples = [];
  try {
    const page = await browser.newPage();
    const logs = [];
    page.on("console", (message) => {
      if (message.type() === "error") logs.push(message.text());
    });
    page.on("pageerror", (error) => logs.push(String(error)));
    await page.goto(`${plan.find((item) => item.name === "feature1").host.origin}/`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await page.waitForSelector('[data-remote="remote-a"] [data-mark]', { timeout: 20000 });
    for (let index = 0; index < 3; index += 1) {
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, 500));
      const token = `hmr${Date.now()}`;
      let fullReload = false;
      const onNavigate = () => {
        fullReload = true;
      };
      page.on("framenavigated", onNavigate);
      const started = Date.now();
      fs.writeFileSync(markFile, `export const mark = "${token}";\n`);
      try {
        await page.waitForFunction(
          (expected) => {
            const element = document.querySelector('[data-remote="remote-a"] [data-mark]');
            return Boolean(element?.textContent?.includes(expected));
          },
          { timeout: 20000 },
          token,
        );
        samples.push({ ms: Date.now() - started, ok: true, fullReload });
      } catch (error) {
        samples.push({
          ms: null,
          ok: false,
          fullReload,
          error: error instanceof Error ? error.message : String(error),
          logs: logs.slice(-10),
        });
        break;
      } finally {
        page.off("framenavigated", onNavigate);
      }
    }
    const other = await browser.newPage();
    await other.goto(`${plan.find((item) => item.name === "feature2").host.origin}/`, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await other.waitForSelector('[data-remote="remote-a"] [data-mark]', { timeout: 20000 });
    const feature2Mark = await other.$eval(
      '[data-remote="remote-a"] [data-mark]',
      (element) => element.textContent?.trim() ?? "",
    );
    const okSamples = samples.filter((sample) => sample.ok);
    return {
      measured: okSamples.length > 0,
      samples,
      medianMs: median(okSamples.map((sample) => sample.ms)),
      anyFullReload: samples.some((sample) => sample.fullReload),
      feature2Mark,
      feature2FileUnchanged: fs.readFileSync(otherFile, "utf8") === otherBefore,
      reason: okSamples.length > 0 ? null : "shell DOM did not show the edited remote mark within 20s",
    };
  } finally {
    fs.writeFileSync(markFile, original);
    await browser.close();
  }
}

function environment() {
  let memory = "";
  try {
    memory = fs.readFileSync("/proc/meminfo", "utf8").split("\n").slice(0, 3).join("; ");
  } catch {
    memory = "unavailable";
  }
  return {
    uname: tryText("uname", ["-a"]),
    os: tryText("bash", ["-lc", "cat /etc/os-release | head -n 5"]),
    node: tryText("node", ["-v"]),
    npm: tryText("npm", ["-v"]),
    git: tryText("git", ["--version"]),
    caddy: tryText(path.join(root, "bin", "caddy"), ["version"]),
    chrome: tryText(process.env.CHROME_PATH || "/usr/local/bin/google-chrome", ["--version"]),
    docker: tryText("docker", ["version", "--format", "{{.Server.Version}}"]),
    nproc: os.cpus().length,
    meminfo: memory,
    tlsNote:
      "HTTP checks set NODE_TLS_REJECT_UNAUTHORIZED=0. Chrome uses --ignore-certificate-errors. skip_install_trust is set, so the Caddy local CA is not installed into the system trust store.",
  };
}

function diskReport() {
  const worktrees = diskBytes(path.join(root, ".worktrees"));
  const nodeModules = sumMatchingDirs(path.join(root, ".worktrees"), "node_modules");
  return {
    worktreeBytes: worktrees,
    worktreeNodeModulesBytes: nodeModules.bytes,
    worktreeNodeModulesDirs: nodeModules.count,
    worktreeSourceBytes:
      worktrees == null ? null : worktrees - nodeModules.bytes,
    caddyDataBytes: diskBytes(path.join(root, ".caddy-data")),
    bareRepoBytes: diskBytes(path.join(root, ".git-remotes")),
    templateNodeModules: sumMatchingDirs(path.join(root, "templates"), "node_modules"),
  };
}

async function measureVariantA() {
  const report = { measured: false };
  await capture("bash", ["scripts/variant-a.sh", "stop", "all"]);
  fs.rmSync(path.join(root, ".caddy-data"), { recursive: true, force: true });
  const caches = clearViteCaches();
  const coldStarted = performance.now();
  await run("bash", ["scripts/variant-a.sh", "start", "all"]);
  report.coldStartMs = Math.round(performance.now() - coldStarted);
  report.viteCachesCleared = caches;
  report.coldStartIncludes =
    "Stopped processes, deleted .caddy-data and every worktree node_modules/.vite, then scripts/variant-a.sh start all. The clock stops when HTTP 200 checks pass for every shell page and remoteEntry of every configured feature. npm ci is not included.";

  await capture("bash", ["scripts/variant-a.sh", "stop", "all"]);
  const warmStarted = performance.now();
  await run("bash", ["scripts/variant-a.sh", "start", "all"]);
  report.warmRestartMs = Math.round(performance.now() - warmStarted);
  report.warmRestartIncludes =
    "Processes stopped. node_modules, Vite caches, and the Caddy data directory from the cold run were kept.";

  await new Promise((resolve) => setTimeout(resolve, 1000));
  report.ram = await sampleRss();
  report.ramIncludes =
    "Sum of RSS for the pidfiles in .run (Caddy and each npm/vite process) plus their child processes. Three samples, one second apart. Median reported.";
  report.disk = diskReport();
  report.hmr = await measureHmr();
  report.measured = true;
  return report;
}

async function measureAddFeature() {
  const before = new Set([
    ...listFiles(path.join(root, "generated")),
    ...listFiles(path.join(root, "variant-b")),
    "workspace.config.json",
  ]);
  const beforeConfig = fs.readFileSync(path.join(root, "workspace.config.json"), "utf8");
  const started = performance.now();
  const output = await capture("bash", ["scripts/add-feature.sh", "feature4", "4"]);
  const elapsedMs = Math.round(performance.now() - started);
  if (output.code !== 0) {
    return {
      measured: false,
      elapsedMs,
      reason: output.stderr || output.stdout,
    };
  }
  const after = new Set([
    ...listFiles(path.join(root, "generated")),
    ...listFiles(path.join(root, "variant-b")),
    "workspace.config.json",
  ]);
  const created = [...after].filter((file) => !before.has(file)).sort();
  const worktreeFiles = listFiles(path.join(root, ".worktrees", "feature4"));
  const steps = output.stdout
    .split("\n")
    .filter((line) => line.startsWith("STEP "))
    .map((line) => line.slice(5));
  return {
    measured: true,
    elapsedMs,
    steps,
    stepCount: steps.length,
    createdGeneratedFiles: created,
    worktreeFilesExcludingNodeModules: worktreeFiles.length,
    configChanged: fs.readFileSync(path.join(root, "workspace.config.json"), "utf8") !== beforeConfig,
    operatorCommands: ["./scripts/mfe.sh add-feature feature4 4"],
    stdout: output.stdout,
  };
}

function parseMem(text) {
  const match = text.trim().match(/^([0-9.]+)\s*([KMG]i?B)/i);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const scale = unit.startsWith("g") ? 1024 * 1024 : unit.startsWith("m") ? 1024 : 1;
  return Math.round(value * scale);
}

async function waitForHttp(timeoutMs) {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeoutMs) {
    const probe = await capture("node", [
      "scripts/verify.mjs",
      "--http-only",
      "feature1",
      "feature2",
      "feature3",
    ]);
    if (probe.code === 0) return;
    last = (probe.stderr || probe.stdout).slice(-500);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`HTTP checks did not pass within ${timeoutMs}ms. ${last}`);
}

async function dockerRam() {
  const samples = [];
  for (let index = 0; index < 3; index += 1) {
    const stats = await capture("docker", [
      "stats",
      "--no-stream",
      "--format",
      "{{.Name}}\t{{.MemUsage}}",
    ]);
    if (stats.code !== 0) {
      return { measured: false, reason: (stats.stderr || stats.stdout).trim() };
    }
    let rssKiB = 0;
    const rows = [];
    for (const line of stats.stdout.split("\n")) {
      if (!line.includes("mfe-")) continue;
      const [name, usage] = line.split("\t");
      const kiB = parseMem(usage?.split("/")[0] ?? "");
      if (kiB == null) continue;
      rssKiB += kiB;
      rows.push({ name, kiB });
    }
    samples.push({ rssKiB, rows });
    if (index < 2) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const medianKiB = median(samples.map((sample) => sample.rssKiB));
  return {
    measured: true,
    samples,
    medianKiB,
    medianMiB: medianKiB == null ? null : Math.round((medianKiB / 1024) * 10) / 10,
  };
}

async function measureVariantB() {
  const probe = await capture("bash", ["scripts/variant-b.sh", "probe"]);
  if (probe.code !== 0) {
    return {
      measured: false,
      reason: (probe.stderr || probe.stdout || "docker probe failed").trim(),
    };
  }
  const report = {
    measured: false,
    probe: probe.stdout.trim(),
    coldStartIncludes:
      "Images pulled first and that time is recorded separately, not added into cold start. Volumes are removed before the clock. The clock starts at compose up and stops when the same HTTP checks as variant A pass. Empty node_modules volumes run npm ci during this cold start.",
  };
  await capture("bash", ["scripts/variant-a.sh", "stop", "all"]);
  const pullStarted = performance.now();
  const pullEdge = await capture("docker", ["compose", "-f", "variant-b/docker-compose.edge.yml", "pull"]);
  const pullFeatures = await capture("bash", [
    "-lc",
    'export NPM_CACHE="$(npm config get cache)"; while IFS= read -r feature; do docker compose -p "mfe-${feature}" -f "generated/compose/${feature}.yml" pull || exit 1; done < <(node scripts/generate.mjs --list-features)',
  ]);
  report.imagePullMs = Math.round(performance.now() - pullStarted);
  if (pullEdge.code !== 0 || pullFeatures.code !== 0) {
    report.reason = (pullEdge.stderr || pullFeatures.stderr || pullEdge.stdout || pullFeatures.stdout || "image pull failed").trim().slice(-2000);
    return report;
  }
  await capture("bash", ["scripts/variant-b.sh", "down", "all"]);
  const coldStarted = performance.now();
  const cold = await capture("bash", ["scripts/variant-b.sh", "start", "all"]);
  if (cold.code !== 0) {
    report.reason = (cold.stderr || cold.stdout || "second compose up failed").trim().slice(-2000);
    return report;
  }
  try {
    await waitForHttp(600000);
  } catch (error) {
    report.reason = error instanceof Error ? error.message : String(error);
    return report;
  }
  report.coldStartMs = Math.round(performance.now() - coldStarted);
  await capture("bash", ["scripts/variant-b.sh", "stop", "all"]);
  const warmStarted = performance.now();
  const warm = await capture("bash", ["scripts/variant-b.sh", "start", "all"]);
  if (warm.code !== 0) {
    report.reason = (warm.stderr || warm.stdout || "warm start failed").trim().slice(-2000);
    report.measured = false;
    return report;
  }
  try {
    await waitForHttp(300000);
  } catch (error) {
    report.reason = error instanceof Error ? error.message : String(error);
    return report;
  }
  report.warmRestartMs = Math.round(performance.now() - warmStarted);
  report.warmRestartIncludes = "Containers stopped, volumes and images kept, then started again.";
  report.ram = await dockerRam();
  const df = await capture("docker", ["system", "df", "-v"]);
  report.dockerSystemDf = df.code === 0 ? df.stdout : df.stderr;
  report.hmr = await measureHmr();
  report.measured = report.hmr.measured || report.coldStartMs != null;
  await capture("bash", ["scripts/variant-b.sh", "stop", "all"]);
  return report;
}

function writeResult() {
  const dir = path.join(root, "results");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "benchmark.json"), `${JSON.stringify(result, null, 2)}\n`);
}

const resultPath = path.join(root, "results", "benchmark.json");
if (only !== "all" && fs.existsSync(resultPath)) {
  const previous = JSON.parse(fs.readFileSync(resultPath, "utf8"));
  if (only !== "a" && previous.variantA) result.variantA = previous.variantA;
  if (only !== "b" && previous.variantB) result.variantB = previous.variantB;
  if (only !== "add" && previous.addFeature) result.addFeature = previous.addFeature;
  if (only === "b" && previous.environment) result.environmentAtVariantA = previous.environment;
}
result.environment = environment();
try {
  if (only === "all" || only === "a") {
    result.variantA = await measureVariantA();
  }
  if (only === "all" || only === "b") {
    result.variantB = await measureVariantB();
  }
  if (only === "all" || only === "add") {
    try {
      result.addFeature = await measureAddFeature();
    } finally {
      const config = JSON.parse(fs.readFileSync(path.join(root, "workspace.config.json"), "utf8"));
      const added = config.features.some((feature) => feature.name === "feature4");
      if (added || fs.existsSync(path.join(root, ".worktrees", "feature4"))) {
        await capture("bash", ["scripts/remove-feature.sh", "feature4"]);
      }
    }
  }
  if (only !== "b") {
    await capture("bash", ["scripts/variant-a.sh", "start", "all"]);
  }
} catch (error) {
  result.error = error instanceof Error ? error.stack ?? error.message : String(error);
  throw error;
} finally {
  result.finishedAt = new Date().toISOString();
  writeResult();
}

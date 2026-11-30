import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  appDir,
  featurePlan,
  loadConfig,
  repoRoot,
  worktreeDir,
  type PlannedFeature,
} from "../../scripts/lib/plan.mjs";
import { classifyProcess, type RuntimeState } from "./classify.ts";
import { bringDown, bringRestart, bringUp, selectTargets, slotLabel, type Slot } from "./control.ts";
import { assess, formatDoctor, type DoctorFacts } from "./doctor.ts";
import { logPath, pidPath, readPid, clearPid } from "./pids.ts";
import { devCommand, isPidAlive, isPortOpen, startDetached, stopPid } from "./process.ts";
import { buildRows, type DashboardRow } from "./rows.ts";

export type CaddyStatus = { state: RuntimeState; pid: number | null };

export type Snapshot = { caddy: CaddyStatus; rows: DashboardRow[] };

export function misePath(): string {
  const extra = path.join(process.env.HOME ?? "", ".local", "bin");
  const parts = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  if (!parts.includes(extra)) parts.unshift(extra);
  return parts.join(path.delimiter);
}

export function mfeStateDir(root = repoRoot()): string {
  return path.join(root, ".mfe");
}

export function loadSlots(root = repoRoot()): { plan: PlannedFeature[]; slots: Slot[] } {
  const config = loadConfig(root);
  const plan = featurePlan(config);
  const slots: Slot[] = [];
  for (const feature of plan) {
    for (const app of feature.apps) {
      slots.push({
        feature: feature.name,
        app: app.id,
        role: app.role,
        node: app.node,
        port: app.port,
        url: app.origin,
        dir: appDir(root, feature.name, app.id),
      });
    }
  }
  return { plan, slots };
}

export async function snapshot(root = repoRoot()): Promise<Snapshot> {
  const { plan, slots } = loadSlots(root);
  const dir = mfeStateDir(root);
  const probes = new Map<string, Awaited<ReturnType<typeof probeSlot>>>();
  await Promise.all(
    slots.map(async (slot) => {
      probes.set(slotLabel(slot), await probeSlot(slot, dir));
    }),
  );
  return {
    caddy: await caddyStatus(root),
    rows: buildRows(plan, (feature, app) => {
      const seen = probes.get(`${feature}/${app}`);
      if (!seen) return { pidAlive: false, hadPidFile: false, portOpen: false, pid: null };
      return seen;
    }),
  };
}

export function filterRows(rows: DashboardRow[], feature?: string, app?: string): DashboardRow[] {
  const picked = new Set(selectTargets(rows, feature, app).map((row) => slotLabel(row)));
  return rows.filter((row) => picked.has(slotLabel(row)));
}

export async function upCommand(feature?: string, app?: string, root = repoRoot()): Promise<string> {
  generate(root);
  const caddyNote = await ensureCaddy(root);
  const result = await bringUp(deps(root, feature, app));
  return summarize(caddyNote, result.started, result.already);
}

export async function downCommand(feature?: string, app?: string, root = repoRoot()): Promise<string> {
  const { slots } = loadSlots(root);
  selectTargets(slots, feature, app);
  const result = await bringDown(deps(root, feature, app));
  if (!feature) stopCaddy(root);
  const stopped = result.stopped.length > 0 ? `stopped ${result.stopped.join(", ")}` : "nothing running";
  return feature ? stopped : `${stopped}; caddy stopped`;
}

export async function restartCommand(feature?: string, app?: string, root = repoRoot()): Promise<string> {
  generate(root);
  const caddyNote = await ensureCaddy(root);
  const result = await bringRestart(deps(root, feature, app));
  return summarize(caddyNote, result.started, result.already);
}

export function readLog(root: string, feature: string, app: string, lines = 80): string {
  const { slots } = loadSlots(root);
  selectTargets(slots, feature, app);
  const file = logPath(mfeStateDir(root), feature, app);
  const text = readLogTail(file, lines);
  if (!text) return `no log for ${feature}/${app}\n`;
  return text.endsWith("\n") ? text : `${text}\n`;
}

export function followLog(root: string, feature: string, app: string): void {
  const file = logPath(mfeStateDir(root), feature, app);
  process.stdout.write(readLog(root, feature, app, 80));
  let position = fs.existsSync(file) ? fs.statSync(file).size : 0;
  setInterval(() => {
    if (!fs.existsSync(file)) return;
    const stat = fs.statSync(file);
    if (stat.size < position) position = 0;
    if (stat.size === position) return;
    const length = stat.size - position;
    const buffer = Buffer.alloc(length);
    const fd = fs.openSync(file, "r");
    fs.readSync(fd, buffer, 0, length, position);
    fs.closeSync(fd);
    position = stat.size;
    process.stdout.write(stripAnsi(buffer.toString("utf8")));
  }, 300);
}

export function openUrl(url: string): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
    child.on("error", () => resolve(url));
    child.unref();
    resolve(`opened ${url}`);
  });
}

export function doctorReport(root = repoRoot()): { text: string; code: number } {
  const checks = assess(gatherDoctor(root));
  return { text: formatDoctor(checks), code: checks.every((check) => check.ok) ? 0 : 1 };
}

async function probeSlot(slot: Slot, dir: string) {
  const file = pidPath(dir, slot.feature, slot.app);
  const pid = readPid(file);
  const pidAlive = pid !== null && isPidAlive(pid);
  const portOpen = await isPortOpen(slot.port);
  return { pidAlive, hadPidFile: pid !== null, portOpen, pid };
}

function deps(root: string, feature?: string, app?: string) {
  const { slots } = loadSlots(root);
  const dir = mfeStateDir(root);
  return {
    slots,
    feature,
    app,
    stateDir: dir,
    portOpen: isPortOpen,
    pidAlive: isPidAlive,
    stop: stopAndWait,
    spawnDev: (slot: Slot) => spawnDev(root, slot),
  };
}

async function spawnDev(root: string, slot: Slot): Promise<number> {
  if (!fs.existsSync(slot.dir)) {
    throw new Error(`missing ${slot.dir}. Run ./scripts/mfe.sh setup`);
  }
  const vite = path.join(slot.dir, "node_modules", ".bin", "vite");
  if (!fs.existsSync(vite)) {
    throw new Error(`missing dependencies in ${slot.dir}. Run ./scripts/mfe.sh setup`);
  }
  const logFile = logPath(mfeStateDir(root), slot.feature, slot.app);
  return startDetached({
    command: devCommand(slot.node),
    cwd: slot.dir,
    logFile,
    env: { ...process.env, PATH: misePath() },
  });
}

async function stopAndWait(pid: number): Promise<void> {
  stopPid(pid);
  for (let i = 0; i < 25; i += 1) {
    if (!isPidAlive(pid)) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already exited.
    }
  }
}

function generate(root: string): void {
  const result = spawnSync(process.execPath, [path.join(root, "scripts", "generate.mjs")], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`generate failed\n${result.stderr || result.stdout}`);
  }
}

export async function caddyStatus(root = repoRoot()): Promise<CaddyStatus> {
  const file = path.join(mfeStateDir(root), "caddy.pid");
  const pid = readPid(file);
  const alive = pid !== null && isPidAlive(pid);
  const portOpen = await isPortOpen(loadConfig(root).httpsPort);
  return {
    state: classifyProcess({ pidAlive: alive, hadPidFile: pid !== null, portOpen }),
    pid: alive ? pid : null,
  };
}

async function ensureCaddy(root: string): Promise<string> {
  const binary = ensureCaddyBinary(root);
  const file = path.join(mfeStateDir(root), "caddy.pid");
  const recorded = readPid(file);
  if (recorded && isPidAlive(recorded)) {
    runChecked(binary, ["reload", "--config", caddyfile(root), "--force"], caddyEnv(root), "caddy reload failed");
    return "caddy reloaded";
  }
  const { httpsPort } = loadConfig(root);
  if (await isPortOpen(httpsPort)) {
    const reloaded = run(binary, ["reload", "--config", caddyfile(root), "--force"], caddyEnv(root));
    if (reloaded.status === 0) return `caddy already on ${httpsPort}; reloaded`;
    throw new Error(`port ${httpsPort} is in use\n${reloaded.stderr || reloaded.stdout}`);
  }
  clearPid(file);
  fs.mkdirSync(mfeStateDir(root), { recursive: true });
  const args = ["start", "--config", caddyfile(root), "--pidfile", file];
  let started = run(binary, args, caddyEnv(root));
  if (started.status !== 0) {
    started = run("sudo", ["-n", "-E", binary, ...args], caddyEnv(root));
  }
  if (started.status !== 0) {
    throw new Error(`caddy did not start\n${started.stderr || started.stdout}`);
  }
  return "caddy started";
}

export function stopCaddy(root = repoRoot()): void {
  const binary = path.join(root, "bin", "caddy");
  if (fs.existsSync(binary)) {
    run(binary, ["stop", "--config", caddyfile(root)], caddyEnv(root));
  }
  const file = path.join(mfeStateDir(root), "caddy.pid");
  const pid = readPid(file);
  if (pid && isPidAlive(pid)) stopPid(pid);
  clearPid(file);
}

function ensureCaddyBinary(root: string): string {
  const binary = path.join(root, "bin", "caddy");
  if (!fs.existsSync(binary)) {
    const installed = spawnSync("bash", [path.join(root, "scripts", "install-caddy.sh")], {
      cwd: root,
      encoding: "utf8",
    });
    if (installed.status !== 0) {
      throw new Error(`caddy install failed\n${installed.stderr || installed.stdout}`);
    }
  }
  return binary;
}

function caddyfile(root: string): string {
  return path.join(root, "generated", "Caddyfile");
}

function caddyEnv(root: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    XDG_DATA_HOME: path.join(root, ".caddy-data"),
    XDG_CONFIG_HOME: path.join(root, ".caddy-config"),
  };
}

function gatherDoctor(root: string): DoctorFacts {
  const config = loadConfig(root);
  const { slots } = loadSlots(root);
  const pins = config.apps.map((app) => ({
    id: app.id,
    expected: app.node,
    actual: readVersion(path.join(root, app.template, ".node-version")),
  }));
  for (const slot of slots) {
    if (!fs.existsSync(slot.dir)) continue;
    pins.push({
      id: `${slot.feature}/${slot.app}`,
      expected: slot.node,
      actual: readVersion(path.join(slot.dir, ".node-version")),
    });
  }
  const env = { ...process.env, PATH: misePath() };
  const mise = spawnSync("mise", ["--version"], { env, encoding: "utf8" });
  const versions = [...new Set(config.apps.map((app) => app.node))];
  const nodeBins = versions.map((version) => {
    const ran = spawnSync(
      "mise",
      ["exec", `node@${version}`, "--", "node", "-p", "process.versions.node"],
      { env, encoding: "utf8" },
    );
    return { version, actual: ran.status === 0 ? ran.stdout.trim() : null };
  });
  const features = [...new Set(slots.map((slot) => slot.feature))];
  const binary = path.join(root, "bin", "caddy");
  const versionText = fs.existsSync(binary) ? spawnSync(binary, ["version"], { encoding: "utf8" }).stdout : "";
  const version = /(\d+\.\d+\.\d+)/.exec(versionText)?.[1] ?? null;
  return {
    pins,
    miseOnPath: mise.status === 0,
    nodeBins,
    worktrees: features.map((feature) => ({
      feature,
      exists: fs.existsSync(worktreeDir(root, feature)),
    })),
    modules: slots.map((slot) => ({
      feature: slot.feature,
      app: slot.app,
      vite: fs.existsSync(path.join(slot.dir, "node_modules", ".bin", "vite")),
    })),
    caddy: { binary: fs.existsSync(binary), version, expected: config.caddyVersion },
  };
}

function readVersion(file: string): string | null {
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, "utf8").trim();
}

function readLogTail(file: string, lines: number): string {
  if (!fs.existsSync(file)) return "";
  const stat = fs.statSync(file);
  if (stat.size === 0) return "";
  const length = Math.min(stat.size, 64 * 1024);
  const buffer = Buffer.alloc(length);
  const fd = fs.openSync(file, "r");
  fs.readSync(fd, buffer, 0, length, stat.size - length);
  fs.closeSync(fd);
  return stripAnsi(buffer.toString("utf8")).split("\n").slice(-lines).join("\n");
}

export function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "");
}

function summarize(caddyNote: string, started: string[], already: string[]): string {
  const parts = [caddyNote];
  if (started.length > 0) parts.push(`started ${started.join(", ")}`);
  if (already.length > 0) parts.push(`already up ${already.join(", ")}`);
  return parts.join("; ");
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  // Caddy daemonizes. A pipe stays open in the grandchild and spawnSync never
  // sees EOF, so the control process writes this log instead of inheriting pipes.
  const log = path.join(mfeStateDir(repoRoot()), "logs", "caddy-ctl.log");
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const fd = fs.openSync(log, "a");
  const result = spawnSync(command, args, { env, stdio: ["ignore", fd, fd] });
  fs.closeSync(fd);
  const tail = readLogTail(log, 20);
  return { status: result.status, stdout: tail, stderr: tail };
}

function runChecked(command: string, args: string[], env: NodeJS.ProcessEnv, message: string): void {
  const result = run(command, args, env);
  if (result.status !== 0) throw new Error(`${message}\n${result.stderr || result.stdout}`);
}

import assert from "node:assert/strict";
import fs from "node:fs";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { featurePlan, loadConfig } from "../../scripts/lib/plan.mjs";
import { parseArgs } from "./args.ts";
import { assess, doctorExitCode } from "./doctor.ts";
import { classifyProcess } from "./classify.ts";
import { formatStatus } from "./format.ts";
import { logPath, pidPath, readPid, writePid } from "./pids.ts";
import { devCommand, isPidAlive, isPortOpen, startDetached, stopPid } from "./process.ts";
import { buildRows } from "./rows.ts";
import { bringRestart, bringUp, selectTargets, startOrder } from "./control.ts";

test("classifyProcess distinguishes up, stopped, crashed, and a foreign port", () => {
  assert.equal(
    classifyProcess({ pidAlive: true, hadPidFile: true, portOpen: true }),
    "up",
  );
  assert.equal(
    classifyProcess({ pidAlive: true, hadPidFile: true, portOpen: false }),
    "up",
  );
  assert.equal(
    classifyProcess({ pidAlive: false, hadPidFile: false, portOpen: false }),
    "stopped",
  );
  assert.equal(
    classifyProcess({ pidAlive: false, hadPidFile: true, portOpen: false }),
    "crashed",
  );
  assert.equal(
    classifyProcess({ pidAlive: false, hadPidFile: false, portOpen: true }),
    "port-in-use",
  );
  assert.equal(
    classifyProcess({ pidAlive: false, hadPidFile: true, portOpen: true }),
    "port-in-use",
  );
});

test("dashboard rows take port, url, and node from the workspace plan", () => {
  const plan = featurePlan(loadConfig());
  const rows = buildRows(plan, () => ({
    pidAlive: false,
    hadPidFile: false,
    portOpen: false,
    pid: null,
  }));
  const shell = rows.find((row) => row.feature === "feature1" && row.app === "shell");
  const remote = rows.find((row) => row.feature === "feature2" && row.app === "remote-a");
  assert.ok(shell);
  assert.equal(shell.port, 4100);
  assert.equal(shell.node, "18.20.8");
  assert.equal(shell.url, "https://shell.feature1.localhost:8443");
  assert.equal(shell.state, "stopped");
  assert.ok(remote);
  assert.equal(remote.port, 4201);
  assert.equal(remote.node, "20.20.2");
  assert.equal(remote.url, "https://remote-a.feature2.localhost:8443");
  assert.equal(rows.length, 9);
});

test("rows reflect a live pid and a port owned by something else", () => {
  const plan = featurePlan(loadConfig()).filter((feature) => feature.name === "feature1");
  const rows = buildRows(plan, (feature, app) => {
    if (app === "shell") {
      return { pidAlive: true, hadPidFile: true, portOpen: true, pid: 42 };
    }
    if (app === "remote-b") {
      return { pidAlive: false, hadPidFile: false, portOpen: true, pid: null };
    }
    return { pidAlive: false, hadPidFile: true, portOpen: false, pid: 7 };
  });
  assert.equal(rows.find((row) => row.app === "shell")?.state, "up");
  assert.equal(rows.find((row) => row.app === "shell")?.pid, 42);
  assert.equal(rows.find((row) => row.app === "remote-a")?.state, "crashed");
  assert.equal(rows.find((row) => row.app === "remote-b")?.state, "port-in-use");
  assert.equal(rows.every((row) => row.feature === "feature1"), true);
});

test("selectTargets and startOrder follow the plan and start remotes first", () => {
  const slots = [
    { feature: "feature1", app: "shell", role: "host" as const },
    { feature: "feature1", app: "remote-a", role: "remote" as const },
    { feature: "feature2", app: "remote-b", role: "remote" as const },
  ];
  assert.deepEqual(
    selectTargets(slots).map((slot) => slot.app),
    ["shell", "remote-a", "remote-b"],
  );
  assert.deepEqual(
    selectTargets(slots, "feature1").map((slot) => slot.app),
    ["shell", "remote-a"],
  );
  assert.deepEqual(selectTargets(slots, "feature2", "remote-b").map((slot) => slot.app), [
    "remote-b",
  ]);
  assert.deepEqual(
    startOrder(selectTargets(slots, "feature1")).map((slot) => slot.app),
    ["remote-a", "shell"],
  );
  assert.throws(() => selectTargets(slots, "missing"), /unknown feature missing/);
  assert.throws(() => selectTargets(slots, "feature1", "remote-b"), /unknown app remote-b/);
  assert.throws(() => selectTargets(slots, undefined, "shell"), /feature/);
});

test("devCommand is mise exec for the pinned Node version", () => {
  assert.deepEqual(devCommand("18.20.8"), [
    "mise",
    "exec",
    "node@18.20.8",
    "--",
    "npm",
    "run",
    "dev",
  ]);
});

test("pid files round-trip and reject garbage", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mfe-pids-"));
  try {
    const file = pidPath(dir, "feature1", "shell");
    assert.equal(logPath(dir, "feature1", "shell"), path.join(dir, "logs", "feature1-shell.log"));
    assert.equal(readPid(file), null);
    writePid(file, 4242);
    assert.equal(readPid(file), 4242);
    fs.writeFileSync(file, "nope\n");
    assert.equal(readPid(file), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("isPortOpen sees a live listener and a closed port", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    assert.equal(await isPortOpen(address.port), true);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
  assert.equal(await isPortOpen(1), false);
});

test("startDetached records a live process and stopPid ends it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mfe-proc-"));
  const logFile = path.join(dir, "app.log");
  let pid = 0;
  try {
    pid = await startDetached({
      command: ["node", "-e", "console.log('ready'); setInterval(() => {}, 1000)"],
      cwd: dir,
      logFile,
    });
    assert.equal(isPidAlive(pid), true);
    let text = "";
    for (let i = 0; i < 20 && !text.includes("ready"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      text = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "";
    }
    assert.match(text, /ready/);
  } finally {
    if (pid) stopPid(pid);
    for (let i = 0; i < 20 && pid && isPidAlive(pid); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await rm(dir, { recursive: true, force: true });
  }
  assert.equal(isPidAlive(pid), false);
});

test("bringUp starts remotes before the host and refuses a foreign port", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mfe-up-"));
  const calls: string[] = [];
  const slots = [
    slot("feature1", "shell", "host", 4100),
    slot("feature1", "remote-a", "remote", 4101),
  ];
  try {
    await assert.rejects(
      () =>
        bringUp({
          slots,
          feature: "feature1",
          stateDir: dir,
          portOpen: async (port) => port === 4101,
          pidAlive: () => false,
          stop: () => {},
          spawnDev: async () => 1,
        }),
      /4101 is in use/,
    );
    const result = await bringUp({
      slots,
      feature: "feature1",
      stateDir: dir,
      portOpen: async () => false,
      pidAlive: () => false,
      stop: () => {},
      spawnDev: async (item) => {
        calls.push(item.app);
        return item.app === "shell" ? 10 : 11;
      },
    });
    assert.deepEqual(calls, ["remote-a", "shell"]);
    assert.deepEqual(result.started, ["feature1/remote-a", "feature1/shell"]);
    assert.equal(readPid(pidPath(dir, "feature1", "shell")), 10);
    calls.length = 0;
    const again = await bringUp({
      slots,
      feature: "feature1",
      app: "shell",
      stateDir: dir,
      portOpen: async () => true,
      pidAlive: (pid) => pid === 10,
      stop: () => {},
      spawnDev: async () => {
        calls.push("spawn");
        return 99;
      },
    });
    assert.deepEqual(again.already, ["feature1/shell"]);
    assert.deepEqual(calls, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("restart stops the live pid before spawning", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mfe-restart-"));
  const events: string[] = [];
  writePid(pidPath(dir, "feature1", "remote-a"), 55);
  const slots = [slot("feature1", "remote-a", "remote", 4101)];
  try {
    await bringRestart({
      slots,
      feature: "feature1",
      app: "remote-a",
      stateDir: dir,
      portOpen: async () => false,
      pidAlive: (pid) => pid === 55,
      stop: (pid) => {
        events.push(`stop:${pid}`);
      },
      spawnDev: async () => {
        events.push("spawn");
        return 56;
      },
    });
    assert.deepEqual(events, ["stop:55", "spawn"]);
    assert.equal(readPid(pidPath(dir, "feature1", "remote-a")), 56);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("parseArgs maps the plain commands and defaults a tty to the TUI", () => {
  assert.deepEqual(parseArgs([], true), { command: "tui" });
  assert.deepEqual(parseArgs([], false), { command: "status", json: false });
  assert.deepEqual(parseArgs(["tui"], false), { command: "tui" });
  assert.deepEqual(parseArgs(["status", "--json"], true), { command: "status", json: true });
  assert.deepEqual(parseArgs(["status", "feature1", "shell"], true), {
    command: "status",
    json: false,
    feature: "feature1",
    app: "shell",
  });
  assert.deepEqual(parseArgs(["up", "feature2"], true), {
    command: "up",
    feature: "feature2",
  });
  assert.deepEqual(parseArgs(["down", "feature2", "remote-b"], true), {
    command: "down",
    feature: "feature2",
    app: "remote-b",
  });
  assert.deepEqual(parseArgs(["restart", "feature1", "shell"], true), {
    command: "restart",
    feature: "feature1",
    app: "shell",
  });
  assert.deepEqual(parseArgs(["logs", "feature1", "shell"], true), {
    command: "logs",
    feature: "feature1",
    app: "shell",
    follow: false,
  });
  assert.deepEqual(parseArgs(["logs", "--follow", "feature3", "remote-a"], true), {
    command: "logs",
    feature: "feature3",
    app: "remote-a",
    follow: true,
  });
  assert.deepEqual(parseArgs(["urls"], true), { command: "urls" });
  assert.deepEqual(parseArgs(["doctor"], true), { command: "doctor" });
  assert.throws(() => parseArgs(["nope"], true), /usage/);
  assert.throws(() => parseArgs(["logs", "feature1"], true), /usage/);
});

test("status text prints the plan url and the probed state", () => {
  const text = formatStatus({
    caddy: { state: "up", pid: 9 },
    rows: [
      {
        feature: "feature1",
        app: "shell",
        node: "18.20.8",
        port: 4100,
        url: "https://shell.feature1.localhost",
        state: "up",
        pid: 9,
      },
    ],
  });
  assert.match(text, /caddy\s+up/);
  assert.match(text, /feature1\s+shell\s+18\.20\.8\s+4100\s+up\s+https:\/\/shell\.feature1\.localhost/);
});

test("doctor fails a drifted pin, a missing worktree, and a missing mise", () => {
  const checks = assess({
    pins: [
      { id: "shell", expected: "18.20.8", actual: "18.20.8" },
      { id: "remote-a", expected: "20.20.2", actual: "20.0.0" },
    ],
    miseOnPath: false,
    nodeBins: [{ version: "18.20.8", actual: null }],
    worktrees: [{ feature: "feature1", exists: false }],
    modules: [{ feature: "feature1", app: "shell", vite: false }],
    caddy: { binary: false, version: null, expected: "2.11.9" },
  });
  assert.equal(checks.find((check) => check.name === "pin shell")?.ok, true);
  assert.match(checks.find((check) => check.name === "pin remote-a")?.detail ?? "", /20\.0\.0/);
  assert.equal(checks.find((check) => check.name === "mise")?.ok, false);
  assert.match(checks.find((check) => check.name === "mise")?.detail ?? "", /install-mise\.sh/);
  assert.equal(checks.find((check) => check.name === "worktree feature1")?.ok, false);
  assert.equal(checks.find((check) => check.name === "modules feature1/shell")?.ok, false);
  assert.equal(checks.find((check) => check.name === "caddy")?.ok, false);
  assert.equal(doctorExitCode(checks), 1);
  assert.equal(
    doctorExitCode([{ name: "pin shell", ok: true, detail: "18.20.8" }]),
    0,
  );
});

function slot(
  feature: string,
  app: string,
  role: "host" | "remote",
  port: number,
) {
  return {
    feature,
    app,
    role,
    node: "18.20.8",
    port,
    url: `https://${app}.${feature}.localhost`,
    dir: `/work/${feature}/${app}`,
  };
}

import { render } from "ink";
import { createElement } from "react";
import { repoRoot } from "../scripts/lib/plan.mjs";
import { parseArgs } from "./core/args.ts";
import { formatStatus, formatUrls } from "./core/format.ts";
import {
  doctorReport,
  downCommand,
  filterRows,
  followLog,
  readLog,
  restartCommand,
  snapshot,
  upCommand,
} from "./core/runtime.ts";
import { Dashboard } from "./tui/App.tsx";

async function main(): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2), Boolean(process.stdout.isTTY));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }

  if (parsed.command === "tui") {
    if (!process.stdout.isTTY) {
      console.error("mfe tui needs a terminal. Use mfe status otherwise.");
      process.exit(1);
    }
    render(createElement(Dashboard));
    return;
  }

  if (parsed.command === "status") {
    const snap = await snapshot();
    const rows = filterRows(snap.rows, parsed.feature, parsed.app);
    if (parsed.json) {
      console.log(JSON.stringify({ caddy: snap.caddy, apps: rows }, null, 2));
    } else {
      console.log(formatStatus({ caddy: snap.caddy, rows }));
    }
    return;
  }

  if (parsed.command === "urls") {
    const snap = await snapshot();
    console.log(formatUrls(snap.rows));
    return;
  }

  if (parsed.command === "doctor") {
    const report = doctorReport();
    process.stdout.write(report.text);
    process.exit(report.code);
  }

  if (parsed.command === "logs") {
    if (parsed.follow) {
      followLog(repoRoot(), parsed.feature, parsed.app);
      return;
    }
    process.stdout.write(readLog(repoRoot(), parsed.feature, parsed.app));
    return;
  }

  const note =
    parsed.command === "up" ? await upCommand(parsed.feature, parsed.app)
    : parsed.command === "down" ? await downCommand(parsed.feature, parsed.app)
    : await restartCommand(parsed.feature, parsed.app);
  console.log(note);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

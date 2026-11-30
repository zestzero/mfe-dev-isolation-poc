import type { RuntimeState } from "./classify.ts";
import type { DashboardRow } from "./rows.ts";

export function formatStatus(snapshot: {
  caddy: { state: RuntimeState | string; pid: number | null };
  rows: DashboardRow[];
}): string {
  const pid = snapshot.caddy.pid ?? "-";
  const header = ["feature", "app", "node", "port", "state", "url"];
  const body = snapshot.rows.map((row) => [
    row.feature,
    row.app,
    row.node,
    String(row.port),
    row.state,
    row.url,
  ]);
  const lines = [`caddy  ${snapshot.caddy.state}  pid ${pid}`, "", formatTable([header, ...body])];
  return `${lines.join("\n")}\n`;
}

export function formatUrls(rows: DashboardRow[]): string {
  return `${rows.map((row) => `${row.feature}  ${row.app}  ${row.url}`).join("\n")}\n`;
}

function formatTable(rows: string[][]): string {
  const widths = rows[0].map((_, index) => Math.max(...rows.map((row) => row[index].length)));
  return rows
    .map((row) => row.map((cell, index) => cell.padEnd(widths[index])).join("  "))
    .join("\n");
}

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function processTable() {
  const text = execFileSync("ps", ["-eo", "pid=,ppid=,rss=,args="], { encoding: "utf8" });
  return text
    .trim()
    .split("\n")
    .map((line) => {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      if (!match) return null;
      return {
        pid: Number(match[1]),
        ppid: Number(match[2]),
        rssKiB: Number(match[3]),
        args: match[4],
      };
    })
    .filter(Boolean);
}

export function treeRssKiB(rootPids, table = processTable()) {
  const children = new Map();
  for (const row of table) {
    const list = children.get(row.ppid) ?? [];
    list.push(row.pid);
    children.set(row.ppid, list);
  }
  const seen = new Set();
  const stack = rootPids.filter((pid) => Number.isInteger(pid) && pid > 0);
  let rssKiB = 0;
  while (stack.length > 0) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    const row = table.find((item) => item.pid === pid);
    if (row) rssKiB += row.rssKiB;
    for (const child of children.get(pid) ?? []) stack.push(child);
  }
  return { rssKiB, pids: [...seen] };
}

export function diskBytes(target) {
  if (!fs.existsSync(target)) return null;
  const output = execFileSync("du", ["-sb", target], { encoding: "utf8" });
  return Number(output.trim().split(/\s+/)[0]);
}

export function sumMatchingDirs(rootDir, dirName) {
  let bytes = 0;
  let count = 0;
  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.name === dirName) {
        const size = diskBytes(full);
        if (size != null) {
          bytes += size;
          count += 1;
        }
        continue;
      }
      if (entry.name === ".git") continue;
      walk(full);
    }
  }
  walk(rootDir);
  return { bytes, count };
}

import fs from "node:fs";
import path from "node:path";

export function pidPath(stateDir: string, feature: string, app: string): string {
  return path.join(stateDir, "pids", `${feature}-${app}.pid`);
}

export function logPath(stateDir: string, feature: string, app: string): string {
  return path.join(stateDir, "logs", `${feature}-${app}.log`);
}

export function readPid(file: string): number | null {
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, "utf8").trim();
  if (!/^[1-9]\d*$/.test(text)) return null;
  return Number(text);
}

export function writePid(file: string, pid: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${pid}\n`);
}

export function clearPid(file: string): void {
  fs.rmSync(file, { force: true });
}

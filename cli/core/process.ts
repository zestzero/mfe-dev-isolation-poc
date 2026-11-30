import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";

export function devCommand(nodeVersion: string): string[] {
  return ["mise", "exec", `node@${nodeVersion}`, "--", "npm", "run", "dev"];
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function isPortOpen(port: number, host = "127.0.0.1", timeoutMs = 200): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (open: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

export async function startDetached(options: {
  command: string[];
  cwd: string;
  logFile: string;
  env?: NodeJS.ProcessEnv;
}): Promise<number> {
  fs.mkdirSync(pathDir(options.logFile), { recursive: true });
  const logFd = fs.openSync(options.logFile, "a");
  const child = spawn(options.command[0], options.command.slice(1), {
    cwd: options.cwd,
    env: options.env ?? process.env,
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
  fs.closeSync(logFd);
  if (!child.pid) throw new Error(`failed to spawn ${options.command.join(" ")}`);
  child.unref();
  return child.pid;
}

export function stopPid(pid: number): void {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // The process was already gone.
    }
  }
}

function pathDir(file: string): string {
  const index = file.lastIndexOf("/");
  return index === -1 ? "." : file.slice(0, index);
}

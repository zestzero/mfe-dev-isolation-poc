import { clearPid, pidPath, readPid, writePid } from "./pids.ts";

export type Slot = {
  feature: string;
  app: string;
  role: "host" | "remote";
  node: string;
  port: number;
  url: string;
  dir: string;
};

export type ControlDeps = {
  slots: Slot[];
  feature?: string;
  app?: string;
  stateDir: string;
  portOpen: (port: number) => Promise<boolean>;
  pidAlive: (pid: number) => boolean;
  stop: (pid: number) => void | Promise<void>;
  spawnDev: (slot: Slot) => Promise<number>;
};

export function selectTargets<T extends { feature: string; app: string }>(
  slots: T[],
  feature?: string,
  app?: string,
): T[] {
  if (app && !feature) throw new Error("app requires a feature");
  if (!feature) return [...slots];
  const inFeature = slots.filter((slot) => slot.feature === feature);
  if (inFeature.length === 0) throw new Error(`unknown feature ${feature}`);
  if (!app) return inFeature;
  const one = inFeature.filter((slot) => slot.app === app);
  if (one.length !== 1) throw new Error(`unknown app ${app} in ${feature}`);
  return one;
}

export function startOrder<T extends { role: string }>(slots: T[]): T[] {
  return [...slots.filter((slot) => slot.role !== "host"), ...slots.filter((slot) => slot.role === "host")];
}

export function stopOrder<T extends { role: string }>(slots: T[]): T[] {
  return [...slots.filter((slot) => slot.role === "host"), ...slots.filter((slot) => slot.role !== "host")];
}

export function slotLabel(slot: { feature: string; app: string }): string {
  return `${slot.feature}/${slot.app}`;
}

export async function bringUp(deps: ControlDeps): Promise<{ started: string[]; already: string[] }> {
  const started: string[] = [];
  const already: string[] = [];
  for (const slot of startOrder(selectTargets(deps.slots, deps.feature, deps.app))) {
    const file = pidPath(deps.stateDir, slot.feature, slot.app);
    const recorded = readPid(file);
    if (recorded !== null && deps.pidAlive(recorded)) {
      already.push(slotLabel(slot));
      continue;
    }
    if (await deps.portOpen(slot.port)) {
      throw new Error(`${slotLabel(slot)} port ${slot.port} is in use`);
    }
    const pid = await deps.spawnDev(slot);
    writePid(file, pid);
    started.push(slotLabel(slot));
  }
  return { started, already };
}

export async function bringDown(deps: ControlDeps): Promise<{ stopped: string[] }> {
  const stopped: string[] = [];
  for (const slot of stopOrder(selectTargets(deps.slots, deps.feature, deps.app))) {
    const file = pidPath(deps.stateDir, slot.feature, slot.app);
    const recorded = readPid(file);
    if (recorded !== null && deps.pidAlive(recorded)) {
      await deps.stop(recorded);
      stopped.push(slotLabel(slot));
    }
    if (recorded !== null) clearPid(file);
  }
  return { stopped };
}

export async function bringRestart(deps: ControlDeps): Promise<{ started: string[]; already: string[] }> {
  await bringDown(deps);
  return bringUp(deps);
}

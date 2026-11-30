import { classifyProcess, type RuntimeState } from "./classify.ts";

export type Probe = {
  pidAlive: boolean;
  hadPidFile: boolean;
  portOpen: boolean;
  pid: number | null;
};

export type DashboardRow = {
  feature: string;
  app: string;
  node: string;
  port: number;
  url: string;
  state: RuntimeState;
  pid: number | null;
};

type PlannedFeature = {
  name: string;
  apps: { id: string; node: string; port: number; origin: string }[];
};

export function buildRows(
  plan: PlannedFeature[],
  probe: (feature: string, app: string, port: number) => Probe,
): DashboardRow[] {
  const rows: DashboardRow[] = [];
  for (const feature of plan) {
    for (const app of feature.apps) {
      const seen = probe(feature.name, app.id, app.port);
      rows.push({
        feature: feature.name,
        app: app.id,
        node: app.node,
        port: app.port,
        url: app.origin,
        state: classifyProcess(seen),
        pid: seen.pidAlive ? seen.pid : null,
      });
    }
  }
  return rows;
}

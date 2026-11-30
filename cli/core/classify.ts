export type RuntimeState = "up" | "stopped" | "crashed" | "port-in-use";

export function classifyProcess(input: {
  pidAlive: boolean;
  hadPidFile: boolean;
  portOpen: boolean;
}): RuntimeState {
  if (input.pidAlive) return "up";
  if (input.portOpen) return "port-in-use";
  if (input.hadPidFile) return "crashed";
  return "stopped";
}

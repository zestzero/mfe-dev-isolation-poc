export type ParsedArgs =
  | { command: "tui" }
  | { command: "status"; json: boolean; feature?: string; app?: string }
  | { command: "up" | "down" | "restart"; feature?: string; app?: string }
  | { command: "logs"; feature: string; app: string; follow: boolean }
  | { command: "urls" }
  | { command: "doctor" };

const USAGE =
  "usage: mfe [tui | status [--json] [feature] [app] | up|down|restart [feature] [app] | logs [--follow] <feature> <app> | urls | doctor]";

export function parseArgs(argv: string[], isTTY: boolean): ParsedArgs {
  const args = [...argv];
  if (args.length === 0) {
    return isTTY ? { command: "tui" } : { command: "status", json: false };
  }
  const command = args.shift();
  if (command === "tui") {
    if (args.length > 0) usage();
    return { command: "tui" };
  }
  if (command === "status") {
    const json = args[0] === "--json";
    if (json) args.shift();
    const [feature, app, extra] = args;
    if (extra || (app && !feature)) usage();
    return { command: "status", json, ...defined(feature, app) };
  }
  if (command === "up" || command === "down" || command === "restart") {
    const [feature, app, extra] = args;
    if (extra) usage();
    return { command, ...defined(feature, app) };
  }
  if (command === "logs") {
    const follow = args[0] === "--follow";
    if (follow) args.shift();
    const [feature, app, extra] = args;
    if (!feature || !app || extra) usage();
    return { command: "logs", feature, app, follow };
  }
  if (command === "urls") {
    if (args.length > 0) usage();
    return { command: "urls" };
  }
  if (command === "doctor") {
    if (args.length > 0) usage();
    return { command: "doctor" };
  }
  usage();
}

function defined(feature?: string, app?: string): { feature?: string; app?: string } {
  return {
    ...(feature ? { feature } : {}),
    ...(app ? { app } : {}),
  };
}

function usage(): never {
  throw new Error(USAGE);
}

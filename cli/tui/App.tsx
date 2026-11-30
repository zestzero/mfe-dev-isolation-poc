import { useEffect, useState } from "react";
import { Box, Text, useApp, useInput } from "ink";
import type { RuntimeState } from "../core/classify.ts";
import type { DashboardRow } from "../core/rows.ts";
import { repoRoot } from "../../scripts/lib/plan.mjs";
import {
  downCommand,
  openUrl,
  readLog,
  restartCommand,
  snapshot,
  upCommand,
  type CaddyStatus,
} from "../core/runtime.ts";

const STATE_COLOR: Record<RuntimeState, "green" | "gray" | "red" | "yellow"> = {
  up: "green",
  stopped: "gray",
  crashed: "red",
  "port-in-use": "yellow",
};

const HELP = "j/k move   s/x/r app   S/X/R feature   l logs   o open   q quit";

export function Dashboard() {
  const { exit } = useApp();
  const [rows, setRows] = useState<DashboardRow[]>([]);
  const [caddy, setCaddy] = useState<CaddyStatus>({ state: "stopped", pid: null });
  const [index, setIndex] = useState(0);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logText, setLogText] = useState("");
  const [message, setMessage] = useState("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const tick = () => {
      snapshot()
        .then((next) => {
          if (!alive) return;
          setRows(next.rows);
          setCaddy(next.caddy);
          setMessage((current) => (current === "loading" ? "" : current));
        })
        .catch((error: unknown) => {
          if (alive) setMessage(messageOf(error));
        });
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const selected = rows[index];

  useEffect(() => {
    if (!logsOpen || !selected) return;
    const pull = () => setLogText(readLog(repoRoot(), selected.feature, selected.app, 28));
    pull();
    const timer = setInterval(pull, 400);
    return () => clearInterval(timer);
  }, [logsOpen, selected?.feature, selected?.app]);

  useInput((input, key) => {
    if (input === "q" || (key.ctrl && input === "c")) {
      exit();
      return;
    }
    if (logsOpen && key.escape) {
      setLogsOpen(false);
      return;
    }
    if (logsOpen || !selected) return;
    if (key.downArrow || input === "j") setIndex((current) => Math.min(rows.length - 1, current + 1));
    if (key.upArrow || input === "k") setIndex((current) => Math.max(0, current - 1));
    if (busy) return;
    if (input === "l") {
      setLogText(readLog(repoRoot(), selected.feature, selected.app, 28));
      setLogsOpen(true);
      return;
    }
    if (input === "o") {
      openUrl(selected.url).then(setMessage);
      return;
    }
    const action =
      input === "s" ? () => upCommand(selected.feature, selected.app)
      : input === "S" ? () => upCommand(selected.feature)
      : input === "x" ? () => downCommand(selected.feature, selected.app)
      : input === "X" ? () => downCommand(selected.feature)
      : input === "r" ? () => restartCommand(selected.feature, selected.app)
      : input === "R" ? () => restartCommand(selected.feature)
      : null;
    if (!action) return;
    setBusy(true);
    setMessage("working");
    action()
      .then((text) => setMessage(text))
      .catch((error: unknown) => setMessage(messageOf(error)))
      .finally(() => setBusy(false));
  });

  return (
    <Box flexDirection="column">
      <Text bold>mfe</Text>
      <Text>
        runtime A2 (mise)   caddy <Text color={STATE_COLOR[caddy.state]}>{caddy.state}</Text>
        {caddy.pid ? `  pid ${caddy.pid}` : ""}
      </Text>
      <Text> </Text>
      {logsOpen && selected ? (
        <Box flexDirection="column">
          <Text bold>
            logs {selected.feature}/{selected.app}
          </Text>
          <Text>{logText || "no log yet"}</Text>
        </Box>
      ) : (
        <Box flexDirection="column">
          <Text dimColor>{"  feature    app        node      port   state         url"}</Text>
          {rows.map((row, rowIndex) => (
            <Text key={`${row.feature}/${row.app}`}>
              <Text color={rowIndex === index ? "cyan" : "gray"}>{rowIndex === index ? "▸" : " "}</Text>
              <Text>
                {" "}
                {row.feature.padEnd(10)} {row.app.padEnd(10)} {row.node.padEnd(8)} {String(row.port).padEnd(6)}{" "}
              </Text>
              <Text color={STATE_COLOR[row.state]}>{row.state.padEnd(12)}</Text>
              <Text> {row.url}</Text>
            </Text>
          ))}
        </Box>
      )}
      <Text> </Text>
      <Text dimColor>{logsOpen ? "esc close   q quit" : HELP}</Text>
      {message ? <Text color="yellow">{message}</Text> : null}
    </Box>
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message.split("\n")[0] : String(error);
}

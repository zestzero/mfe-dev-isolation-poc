import { defineConfig, loadEnv, type Plugin, type PluginOption } from "vite";
import react from "@vitejs/plugin-react";
import { federation } from "@module-federation/vite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function required(env: Record<string, string>, key: string): string {
  const value = env[key];
  if (!value) {
    throw new Error(
      `${key} is unset. Ports and remote entry URLs come from .env.local (scripts/mfe.sh generate), not from this file.`,
    );
  }
  return value;
}

// @module-federation/vite 1.16 re-exports only part of /@react-refresh.
// plugin-react calls RefreshRuntime.getRefreshReg, so serve the full runtime.
function fullReactRefresh(): Plugin {
  return {
    name: "full-react-refresh",
    apply: "serve",
    enforce: "pre",
    configureServer(server) {
      const runtimePath = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "node_modules/@vitejs/plugin-react/dist/refresh-runtime.js",
      );
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== "/@react-refresh") return next();
        res.setHeader("Content-Type", "text/javascript");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.end(fs.readFileSync(runtimePath, "utf8"));
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const port = Number(required(env, "PORT"));
  const origin = required(env, "PUBLIC_ORIGIN");
  const hmrHost = required(env, "HMR_HOST");
  const polling = env.WATCH_POLLING === "1";
  const pollInterval = Number(env.WATCH_POLL_INTERVAL || "200");

  return {
    plugins: [
      fullReactRefresh(),
      federation({
        name: "shell",
        filename: "remoteEntry.js",
        remotes: {
          remote_a: {
            type: "module",
            name: "remote_a",
            entry: required(env, "VITE_REMOTE_A_URL"),
          },
          remote_b: {
            type: "module",
            name: "remote_b",
            entry: required(env, "VITE_REMOTE_B_URL"),
          },
        },
        shared: {
          react: { singleton: true, requiredVersion: "19.3.1" },
          "react-dom": { singleton: true, requiredVersion: "19.3.1" },
        },
        dev: { remoteHmr: true },
        dts: false,
      }) as PluginOption,
      react(),
    ],
    server: {
      host: env.HOST || "0.0.0.0",
      port,
      strictPort: true,
      origin,
      cors: true,
      allowedHosts: [hmrHost, "localhost", "127.0.0.1"],
      hmr: {
        host: hmrHost,
        protocol: required(env, "HMR_PROTOCOL") === "wss" ? "wss" : "ws",
        clientPort: Number(required(env, "HMR_CLIENT_PORT")),
      },
      watch: polling ? { usePolling: true, interval: pollInterval } : undefined,
    },
    build: { target: "chrome131" },
  };
});

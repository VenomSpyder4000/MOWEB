#!/usr/bin/env node
/**
 * One-command local stack: tiny IRC server + WebSocket gateway + Vite.
 *
 *   npm run dev:local
 *
 * Open http://127.0.0.1:5173 in two tabs, use two usernames, and join
 * #mysterychannel. On localhost the client defaults to ws://127.0.0.1:8090,
 * which matches this stack; hosted builds default to the public gateway.
 */
import { spawn } from "node:child_process";
import process from "node:process";

const children = [];

function run(name, cmd, args, env = {}) {
  const child = spawn(cmd, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
  children.push(child);
  const tag = `[${name}]`;
  child.stdout.on("data", (d) => process.stdout.write(`${tag} ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`${tag} ${d}`));
  child.on("exit", (code) => {
    if (code !== 0 && code !== null) console.error(`${tag} exited with ${code}`);
  });
  return child;
}

run("irc", process.execPath, ["scripts/dev-irc.mjs"], { PORT: "6667" });
run("gateway", process.execPath, ["scripts/gateway.mjs"], {
  IRC_HOST: "127.0.0.1",
  IRC_PORT: "6667",
  IRC_TLS: "0",
  GATEWAY_PORT: "8090",
});
run("vite", process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1"]);

function stop() {
  for (const c of children) {
    if (!c.killed) c.kill("SIGINT");
  }
  setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

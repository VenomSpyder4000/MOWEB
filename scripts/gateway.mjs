#!/usr/bin/env node
/**
 * Minimal WebSocket <-> IRC TCP/TLS gateway.
 *
 * Browsers cannot open raw TCP sockets. This is a dumb pipe: all Mystery
 * Online protocol logic stays in the browser. Run it next to the web client.
 *
 *   node scripts/gateway.mjs
 *   IRC_HOST=irc.swiftirc.net IRC_PORT=6666 node scripts/gateway.mjs
 *   IRC_TLS=1 IRC_PORT=6697 node scripts/gateway.mjs
 *
 * A client may override the target with query parameters:
 *   ws://127.0.0.1:8090/?host=127.0.0.1&port=6667&tls=0
 *
 * Do not expose this publicly without authentication and an allow-list; it is
 * a general-purpose TCP proxy.
 */
import net from "node:net";
import tls from "node:tls";
import process from "node:process";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.GATEWAY_PORT || 8090);
const BIND = process.env.GATEWAY_BIND || "127.0.0.1";
const DEFAULT_HOST = process.env.IRC_HOST || "irc.swiftirc.net";
const DEFAULT_PORT = Number(process.env.IRC_PORT || 6666);
const DEFAULT_TLS = process.env.IRC_TLS === "1" || process.env.IRC_TLS === "true";
const ALLOWED = (process.env.ALLOWED_HOSTS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function allowed(host) {
  return ALLOWED.length === 0 || ALLOWED.includes(host);
}

const wss = new WebSocketServer({ port: PORT, host: BIND });

wss.on("listening", () => {
  console.log(`[gateway] ws://${BIND}:${PORT} -> ${DEFAULT_HOST}:${DEFAULT_PORT}${DEFAULT_TLS ? " (TLS)" : ""}`);
  if (!ALLOWED.length) console.log("[gateway] ALLOWED_HOSTS is empty: any target host is accepted (local use only).");
});

wss.on("connection", (ws, req) => {
  let url;
  try {
    url = new URL(req.url || "/", `ws://${req.headers.host || "localhost"}`);
  } catch {
    ws.close(1008, "bad url");
    return;
  }
  const host = url.searchParams.get("host") || DEFAULT_HOST;
  const port = Number(url.searchParams.get("port") || DEFAULT_PORT);
  const useTls = (url.searchParams.get("tls") ?? String(DEFAULT_TLS)) === "1" ||
    (url.searchParams.get("tls") ?? "") === "true";

  if (!allowed(host)) {
    ws.close(1008, "host not allowed");
    return;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    ws.close(1008, "bad port");
    return;
  }

  const socket = useTls
    ? tls.connect({ host, port, servername: host })
    : net.connect({ host, port });
  let open = false;
  let pending = [];

  const fail = (reason) => {
    try {
      ws.close(1011, reason);
    } catch {
      // ignore
    }
    socket.destroy();
  };

  socket.setNoDelay(true);
  socket.setTimeout(0);

  socket.on(useTls ? "secureConnect" : "connect", () => {
    open = true;
    for (const chunk of pending) socket.write(chunk);
    pending = [];
  });
  socket.on("data", (data) => {
    if (ws.readyState === ws.OPEN) ws.send(data.toString("utf8"));
  });
  socket.on("error", (err) => fail(err.message));
  socket.on("close", () => {
    try {
      ws.close(1000, "IRC closed");
    } catch {
      // ignore
    }
  });
  socket.on("timeout", () => fail("timeout"));

  ws.on("message", (data) => {
    const text = data.toString();
    if (open) socket.write(text);
    else pending.push(text);
  });
  ws.on("close", () => socket.destroy());
  ws.on("error", () => socket.destroy());
});

process.on("SIGINT", () => {
  console.log("\n[gateway] stopping");
  wss.close();
  process.exit(0);
});

#!/usr/bin/env node
/**
 * Tiny local IRC server for development and acceptance testing.
 * Not a real IRC implementation: just enough for Mystery Online's client.
 *
 *   node scripts/dev-irc.mjs            # 127.0.0.1:6667
 *   PORT=6668 node scripts/dev-irc.mjs
 *
 * Then run the gateway against it (the dev-stack script does both):
 *   IRC_HOST=127.0.0.1 IRC_PORT=6667 node scripts/gateway.mjs
 */
import net from "node:net";
import process from "node:process";

const PORT = Number(process.env.PORT || 6667);
const HOST = process.env.HOST || "127.0.0.1";
const SERVER = process.env.SERVER_NAME || "local.mo.test";

const clients = new Set();
const channels = new Map(); // name -> Set<client>
const nicks = new Map(); // nick -> client

let nextId = 1;

function send(client, line) {
  if (client.socket.writable) client.socket.write(line + "\r\n");
}

function serverLine(client, code, text) {
  send(client, `:${SERVER} ${code} ${client.nick || "*"} :${text}`);
}

function namesFor(channel) {
  const members = [...(channels.get(channel) ?? [])];
  return members.map((c) => c.nick).join(" ");
}

function send353(client, channel) {
  send(client, `:${SERVER} 353 ${client.nick} = ${channel} :${namesFor(channel)}`);
}

function send366(client, channel) {
  send(client, `:${SERVER} 366 ${client.nick} ${channel} :End of /NAMES list.`);
}

function broadcast(channel, line, except) {
  for (const c of channels.get(channel) ?? []) {
    if (c !== except) send(c, line);
  }
}

function prefix(client) {
  return `${client.nick}!${client.user || "user"}@localhost`;
}

function join(client, channel) {
  if (!channels.has(channel)) channels.set(channel, new Set());
  const set = channels.get(channel);
  if (set.has(client)) return;
  for (const other of set) send(other, `:${prefix(client)} JOIN ${channel}`);
  set.add(client);
  client.channels.add(channel);
  send(client, `:${prefix(client)} JOIN ${channel}`);
  send353(client, channel);
  send366(client, channel);
}

function part(client, channel, reason = "Leaving") {
  const set = channels.get(channel);
  if (!set?.has(client)) return;
  broadcast(channel, `:${prefix(client)} PART ${channel} :${reason}`, client);
  set.delete(client);
  client.channels.delete(channel);
  if (!set.size) channels.delete(channel);
}

function quit(client, reason = "Quit") {
  for (const ch of [...client.channels]) {
    broadcast(ch, `:${prefix(client)} QUIT :${reason}`, client);
    channels.get(ch)?.delete(client);
    if (!channels.get(ch)?.size) channels.delete(ch);
  }
  if (client.nick) nicks.delete(client.nick);
  clients.delete(client);
  client.socket.end();
}

function register(client) {
  if (client.registered || !client.nick || !client.user) return;
  client.registered = true;
  serverLine(client, "001", `Welcome to the local Mystery Online test server, ${client.nick}`);
  serverLine(client, "002", `Your host is ${SERVER}`);
  serverLine(client, "003", "This server was created for local testing");
  serverLine(client, "004", `${SERVER} dev-irc o o`);
  serverLine(client, "005", "CHANTYPES=# PREFIX=(ov)@+ NETWORK=MOLocal :are supported");
  serverLine(client, "375", `- ${SERVER} Message of the day -`);
  serverLine(client, "372", "- Local development server. Be nice.");
  serverLine(client, "376", "End of /MOTD command.");
}

function handleLine(client, line) {
  if (!line.trim()) return;
  let rest = line;
  let prefixText = "";
  if (rest.startsWith(":")) {
    const sp = rest.indexOf(" ");
    prefixText = rest.slice(1, sp);
    rest = rest.slice(sp + 1);
  }
  const trailingIdx = rest.indexOf(" :");
  let trailing = null;
  let middle = rest;
  if (trailingIdx >= 0) {
    trailing = rest.slice(trailingIdx + 2);
    middle = rest.slice(0, trailingIdx);
  }
  const params = middle.split(" ").filter(Boolean);
  const command = (params.shift() ?? "").toUpperCase();

  switch (command) {
    case "NICK": {
      const newNick = (trailing ?? params[0] ?? "").trim();
      if (!newNick) return;
      const existing = nicks.get(newNick);
      if (existing && existing !== client) {
        send(client, `:${SERVER} 433 ${client.nick || "*"} ${newNick} :Nickname is already in use`);
        return;
      }
      const old = client.nick;
      if (old) nicks.delete(old);
      client.nick = newNick;
      nicks.set(newNick, client);
      if (old && old !== newNick) {
        for (const ch of client.channels) broadcast(ch, `:${old}!${client.user || "user"}@localhost NICK :${newNick}`);
      }
      register(client);
      return;
    }
    case "USER": {
      client.user = params[0] || "user";
      register(client);
      return;
    }
    case "PASS":
      return;
    case "CAP":
      if ((params[0] || "").toUpperCase() === "LS") send(client, `:${SERVER} CAP * LS :`);
      return;
    case "PING":
      send(client, `:${SERVER} PONG ${SERVER} :${trailing ?? ""}`);
      return;
    case "PONG":
      return;
    case "MODE":
      if (params[0]) send(client, `:${params[0]} MODE ${params[0]} ${params.slice(1).join(" ")}`);
      return;
    case "JOIN": {
      const list = (trailing ?? params[0] ?? "").split(",");
      for (const ch of list) {
        const name = ch.trim();
        if (name.startsWith("#")) join(client, name);
      }
      return;
    }
    case "PART": {
      for (const ch of (params[0] ?? "").split(",")) part(client, ch, trailing ?? "Leaving");
      return;
    }
    case "KICK": {
      const ch = params[0] ?? "";
      const victimNick = params[1] ?? "";
      const victim = nicks.get(victimNick);
      const members = channels.get(ch);
      if (!ch || !victim || !members?.has(victim)) return;
      // Development server: no privilege checks, so a test client can kick.
      broadcast(ch, `:${prefix(client)} KICK ${ch} ${victimNick} :${trailing ?? "Kicked"}`);
      members.delete(victim);
      victim.channels.delete(ch);
      if (!members.size) channels.delete(ch);
      return;
    }
    case "QUIT":
      quit(client, trailing ?? "Quit");
      return;
    case "NAMES": {
      const ch = params[0];
      if (ch && channels.has(ch)) {
        send353(client, ch);
        send366(client, ch);
      }
      return;
    }
    case "PRIVMSG": {
      const target = params[0] ?? "";
      const text = trailing ?? "";
      if (target.startsWith("#")) {
        broadcast(target, `:${prefix(client)} PRIVMSG ${target} :${text}`, client);
      } else {
        const dest = nicks.get(target);
        if (dest) send(dest, `:${prefix(client)} PRIVMSG ${dest.nick} :${text}`);
        else send(client, `:${SERVER} 401 ${client.nick} ${target} :No such nick`);
      }
      return;
    }
    case "NOTICE":
      return;
    case "WHO":
      serverLine(client, "315", `${params[0] ?? "*"} :End of /WHO list.`);
      return;
    default:
      return;
  }
}

const server = net.createServer((socket) => {
  const client = {
    id: nextId++,
    socket,
    nick: null,
    user: null,
    registered: false,
    channels: new Set(),
    buffer: "",
  };
  clients.add(client);
  socket.setNoDelay(true);
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    client.buffer += chunk;
    const lines = client.buffer.split(/\r?\n/);
    client.buffer = lines.pop() ?? "";
    for (const line of lines) handleLine(client, line);
  });
  socket.on("close", () => {
    if (client.nick) quit(client, "Connection closed");
    else clients.delete(client);
  });
  socket.on("error", () => {
    clients.delete(client);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[dev-irc] listening on ${HOST}:${PORT} (default client channel #mysterychannel)`);
});

process.on("SIGINT", () => {
  console.log("\n[dev-irc] stopping");
  for (const c of clients) c.socket.end();
  server.close(() => process.exit(0));
});

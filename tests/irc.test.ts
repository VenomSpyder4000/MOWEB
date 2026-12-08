import { afterEach, describe, expect, it, vi } from "vitest";
import { IRCClient } from "../src/net/irc";

class FakeSocket {
  static OPEN = 1;
  static instances: FakeSocket[] = [];

  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { reason: string; code: number }) => void) | null = null;

  constructor(
    readonly url: string,
    readonly protocols?: string | string[],
  ) {
    FakeSocket.instances.push(this);
  }

  send(line: string): void {
    this.sent.push(line);
  }

  close(): void {
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  receive(text: string): void {
    this.onmessage?.({ data: text });
  }
}

function connectClient(): IRCClient {
  const irc = new IRCClient();
  irc.connect({ url: "ws://gateway.test", nick: "Me", channel: "#mysterychannel" });
  return irc;
}

function latestSocket(): FakeSocket {
  const socket = FakeSocket.instances.at(-1);
  if (!socket) throw new Error("no fake socket");
  return socket;
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeSocket.instances = [];
});

describe("IRCClient channel delivery", () => {
  it("shows a duplicated channel frame only once", () => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("WebSocket", FakeSocket);

    const seen: string[] = [];
    const irc = new IRCClient();
    irc.setHandlers({ onChannelMessage: (nick, text) => seen.push(`${nick}: ${text}`) });
    irc.connect({ url: "ws://gateway.test", nick: "Me", channel: "#mysterychannel" });
    const socket = latestSocket();
    socket.open();

    socket.receive(
      ":Alice!u@h PRIVMSG #mysterychannel :hello\r\n" +
        ":Alice!u@h PRIVMSG #mysterychannel :hello\r\n",
    );
    expect(seen).toEqual(["Alice: hello"]);

    socket.receive(":Alice!u@h PRIVMSG #mysterychannel :hello again\r\n");
    expect(seen).toEqual(["Alice: hello", "Alice: hello again"]);
  });

  it("ignores callbacks from a socket replaced by a reconnect", () => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("WebSocket", FakeSocket);

    const seen: string[] = [];
    const irc = new IRCClient();
    irc.setHandlers({ onChannelMessage: (nick, text) => seen.push(`${nick}: ${text}`) });
    irc.connect({ url: "ws://gateway.test", nick: "Me", channel: "#mysterychannel" });
    const first = latestSocket();
    first.open();

    irc.connect({ url: "ws://gateway.test", nick: "Me", channel: "#mysterychannel" });
    const second = latestSocket();
    expect(second).not.toBe(first);
    second.open();

    first.receive(":Alice!u@h PRIVMSG #mysterychannel :stale\r\n");
    expect(seen).toEqual([]);

    second.receive(":Bob!u@h PRIVMSG #mysterychannel :fresh\r\n");
    expect(seen).toEqual(["Bob: fresh"]);
  });
});

describe("IRCClient companion channel", () => {
  it("joins the companion channel after the main JOIN and routes its events", () => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("WebSocket", FakeSocket);

    const events: string[] = [];
    const irc = new IRCClient();
    irc.setHandlers({
      onJoined: () => events.push("joined"),
      onNames: (nicks) => events.push(`names:${nicks.join(",")}`),
      onCompanionReady: () => events.push("companion-ready"),
      onCompanionNames: (nicks) => events.push(`companion-names:${nicks.join(",")}`),
      onCompanionJoin: (nick) => events.push(`companion-join:${nick}`),
      onCompanionPart: (nick) => events.push(`companion-part:${nick}`),
      onCompanionNick: (oldNick, newNick) => events.push(`companion-nick:${oldNick}>${newNick}`),
      onCompanionQuit: (nick) => events.push(`companion-quit:${nick}`),
      onCompanionRejected: (reason) => events.push(`rejected:${reason}`),
    });
    irc.connect({
      url: "ws://gateway.test",
      nick: "Me",
      channel: "#mysterychannel",
      companionChannel: "#mysterychannel-web",
    });
    const socket = latestSocket();
    socket.open();
    socket.receive(":server 001 Me :welcome\r\n");
    expect(socket.sent).toContain("JOIN #mysterychannel\r\n");

    socket.receive(":Me!u@h JOIN #mysterychannel\r\n");
    expect(events).toContain("joined");
    expect(socket.sent).toContain("JOIN #mysterychannel-web\r\n");
    expect(irc.hasCompanion).toBe(false);
    expect(irc.sendCompanion("xf1#0#0#1#0#0#RedHerring")).toBe(false);

    socket.receive(":server 353 Me = #mysterychannel :Alice\r\n");
    socket.receive(":server 353 Me = #mysterychannel-web :Bob\r\n");
    expect(events).toContain("names:Alice");
    expect(events).toContain("companion-names:Bob");
    expect(events).not.toContain("names:Bob");

    socket.receive(":Me!u@h JOIN #mysterychannel-web\r\n");
    expect(events).toContain("companion-ready");
    expect(irc.hasCompanion).toBe(true);
    expect(irc.sendCompanion("xf1#0#0#1#0#0#RedHerring")).toBe(true);
    expect(socket.sent).toContain("PRIVMSG #mysterychannel-web :xf1#0#0#1#0#0#RedHerring\r\n");

    socket.receive(":Bob!u@h JOIN #mysterychannel-web\r\n");
    socket.receive(":Bob!u@h NICK :Robert\r\n");
    socket.receive(":Robert!u@h PART #mysterychannel-web :bye\r\n");
    socket.receive(":Alice!u@h QUIT :bye\r\n");
    expect(events).toContain("companion-join:Bob");
    expect(events).toContain("companion-nick:Bob>Robert");
    expect(events).toContain("companion-part:Robert");
    expect(events).toContain("companion-quit:Alice");
  });

  it("drops duplicate companion frames but keeps main-channel delivery separate", () => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("WebSocket", FakeSocket);

    const main: string[] = [];
    const companion: string[] = [];
    const irc = new IRCClient();
    irc.setHandlers({
      onChannelMessage: (nick, text) => main.push(`${nick}: ${text}`),
      onCompanionMessage: (nick, text) => companion.push(`${nick}: ${text}`),
    });
    irc.connect({
      url: "ws://gateway.test",
      nick: "Me",
      channel: "#mysterychannel",
      companionChannel: "#mysterychannel-web",
    });
    const socket = latestSocket();
    socket.open();

    socket.receive(
      ":Alice!u@h PRIVMSG #mysterychannel-web :xf1#0#0#1#0#0#RedHerring\r\n" +
        ":Alice!u@h PRIVMSG #mysterychannel-web :xf1#0#0#1#0#0#RedHerring\r\n",
    );
    expect(companion).toEqual(["Alice: xf1#0#0#1#0#0#RedHerring"]);
    expect(main).toEqual([]);
  });

  it("disables sharing silently when the companion JOIN is refused", () => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("WebSocket", FakeSocket);

    const rejected: string[] = [];
    const irc = new IRCClient();
    irc.setHandlers({ onCompanionRejected: (reason) => rejected.push(reason) });
    irc.connect({
      url: "ws://gateway.test",
      nick: "Me",
      channel: "#mysterychannel",
      companionChannel: "#mysterychannel-web",
    });
    const socket = latestSocket();
    socket.open();
    socket.receive(":server 001 Me :welcome\r\n");
    socket.receive(":Me!u@h JOIN #mysterychannel\r\n");
    socket.receive(":server 473 Me #mysterychannel-web :Cannot join channel (+i)\r\n");
    expect(rejected).toHaveLength(1);
    expect(irc.hasCompanion).toBe(false);
  });
});

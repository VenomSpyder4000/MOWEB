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

/**
 * Small IRC client over WebSocket (IRCv3 text.ircv3.net: one line per frame).
 * Falls back to a plain WebSocket if the endpoint does not negotiate the
 * subprotocol. Handles the subset of IRC that Mystery Online needs, plus
 * PART/KICK/NICK and automatic reconnects with backoff.
 */

export interface IRCConfig {
  url: string;
  nick: string;
  channel: string;
  key?: string;
  /** Sent as USER <nick> 0 * :<realname>. */
  realname?: string;
}

export interface IRCHandlers {
  onSocketOpen?: () => void;
  onRegistered?: () => void;
  onJoined?: () => void;
  onChannelMessage?: (nick: string, text: string) => void;
  onPrivateMessage?: (nick: string, text: string) => void;
  onJoin?: (nick: string) => void;
  onPart?: (nick: string) => void;
  onQuit?: (nick: string) => void;
  onKick?: (nick: string) => void;
  onSelfKicked?: (reason: string) => void;
  onNick?: (oldNick: string, newNick: string) => void;
  onNames?: (nicks: string[]) => void;
  onNickInUse?: (suggested: string) => void;
  onSelfNick?: (nick: string) => void;
  onNotice?: (text: string) => void;
  onDisconnected?: (reason: string) => void;
  onReconnecting?: (attempt: number, delayMs: number) => void;
  onError?: (message: string) => void;
}

const PREFIX_CHARS = /^[@+%&~]/;

export class IRCClient {
  private ws: WebSocket | null = null;
  private config: IRCConfig | null = null;
  private handlers: IRCHandlers = {};
  private manualClose = false;
  private hasJoined = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private trySubprotocol = true;
  private subprotocolFallbackDone = false;
  private buffer = "";

  setHandlers(handlers: IRCHandlers): void {
    this.handlers = handlers;
  }

  connect(config: IRCConfig): void {
    this.config = { ...config };
    this.manualClose = false;
    this.hasJoined = false;
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  disconnect(): void {
    this.manualClose = true;
    this.hasJoined = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  get connected(): boolean {
    return this.hasJoined;
  }

  get nick(): string {
    return this.config?.nick ?? "";
  }

  get channel(): string {
    return this.config?.channel ?? "";
  }

  sendPayload(payload: string): void {
    this.sendRaw(`PRIVMSG ${this.channel} :${payload}`);
  }

  sendPrivate(target: string, text: string): void {
    this.sendRaw(`PRIVMSG ${target} :${text}`);
  }

  sendMode(target: string, flags: string): void {
    this.sendRaw(`MODE ${target} ${flags}`);
  }

  sendRaw(line: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.handlers.onError?.("Not connected to IRC.");
      return;
    }
    const clean = line.replace(/[\r\n]/g, " ");
    this.ws.send(clean + "\r\n");
  }

  private openSocket(): void {
    if (!this.config) return;
    const { url } = this.config;
    let ws: WebSocket;
    try {
      ws = this.trySubprotocol ? new WebSocket(url, ["text.ircv3.net"]) : new WebSocket(url);
    } catch (err) {
      this.handlers.onError?.(`Bad WebSocket URL: ${String(err)}`);
      return;
    }
    this.ws = ws;
    this.buffer = "";
    let opened = false;

    ws.onopen = () => {
      opened = true;
      this.reconnectAttempt = 0;
      this.handlers.onSocketOpen?.();
      this.register();
    };

    ws.onmessage = (ev) => {
      const data = typeof ev.data === "string" ? ev.data : "";
      this.consume(data);
    };

    ws.onerror = () => {
      // Do not spam; close handler decides whether to reconnect.
    };

    ws.onclose = (ev) => {
      this.hasJoined = false;
      if (!opened && this.trySubprotocol && !this.subprotocolFallbackDone) {
        // The endpoint may reject the IRCv3 subprotocol; retry once without it.
        this.subprotocolFallbackDone = true;
        this.trySubprotocol = false;
        this.openSocket();
        return;
      }
      if (this.manualClose) return;
      this.handlers.onDisconnected?.(ev.reason || `socket closed (${ev.code})`);
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.reconnectTimer !== null) return;
    const attempt = Math.min(this.reconnectAttempt + 1, 6);
    this.reconnectAttempt = attempt;
    const delay = Math.min(30_000, 1000 * 2 ** (attempt - 1));
    this.handlers.onReconnecting?.(attempt, delay);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private register(): void {
    if (!this.config) return;
    const { nick, realname } = this.config;
    this.sendRaw(`NICK ${nick}`);
    this.sendRaw(`USER ${nick} 0 * :${(realname || nick).replace(/[:\r\n]/g, " ")}`);
  }

  private consume(data: string): void {
    this.buffer += data;
    // Some gateways omit CRLF; split on either and keep the remainder.
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim().length) this.handleLine(line);
    }
    // Guard against a gateway that never sends newlines.
    if (this.buffer.length > 16_384) {
      this.handleLine(this.buffer);
      this.buffer = "";
    }
  }

  private handleLine(line: string): void {
    let rest = line;
    let prefix = "";
    if (rest.startsWith(":")) {
      const sp = rest.indexOf(" ");
      prefix = rest.slice(1, sp);
      rest = rest.slice(sp + 1);
    }
    const trailingIdx = rest.indexOf(" :");
    let trailing: string | null = null;
    let middle = rest;
    if (trailingIdx >= 0) {
      trailing = rest.slice(trailingIdx + 2);
      middle = rest.slice(0, trailingIdx);
    }
    const params = middle.split(" ").filter((p) => p.length > 0);
    const command = (params.shift() ?? "").toUpperCase();
    const nick = prefix.split("!")[0] || prefix;

    switch (command) {
      case "PING":
        this.sendRaw(`PONG :${trailing ?? params[0] ?? ""}`);
        break;
      case "001":
        this.handlers.onRegistered?.();
        this.joinChannel();
        break;
      case "433":
      case "432": {
        const current = this.config?.nick ?? "";
        if (current.length < 16) {
          const next = current + "_";
          this.config!.nick = next;
          this.handlers.onSelfNick?.(next);
          this.sendRaw(`NICK ${next}`);
        } else {
          this.handlers.onNickInUse?.(current);
        }
        break;
      }
      case "353": {
        // :server 353 me = #chan :@a +b c
        const namesRaw = trailing ?? "";
        const nicks = namesRaw
          .split(/\s+/)
          .map((n) => n.replace(PREFIX_CHARS, "").replace(/^:/, ""))
          .filter(
            (n) =>
              n.length > 0 &&
              n !== "=" &&
              n !== "*" &&
              !n.startsWith("#") &&
              n !== this.config?.nick &&
              n !== "ChanServ",
          );
        this.handlers.onNames?.([...new Set(nicks)]);
        break;
      }
      case "JOIN": {
        const channel = (trailing ?? params[0] ?? "").toLowerCase();
        if (channel !== (this.config?.channel ?? "").toLowerCase()) break;
        if (nick === this.config?.nick) {
          if (!this.hasJoined) {
            this.hasJoined = true;
            this.handlers.onJoined?.();
          }
        } else {
          this.handlers.onJoin?.(nick);
        }
        break;
      }
      case "PART": {
        const channel = (params[0] ?? "").toLowerCase();
        if (channel !== (this.config?.channel ?? "").toLowerCase()) break;
        this.handlers.onPart?.(nick);
        break;
      }
      case "QUIT":
        this.handlers.onQuit?.(nick);
        break;
      case "KICK": {
        const channel = (params[0] ?? "").toLowerCase();
        if (channel !== (this.config?.channel ?? "").toLowerCase()) break;
        const victim = params[1] ?? nick;
        if (victim.toLowerCase() === (this.config?.nick ?? "").toLowerCase()) {
          this.hasJoined = false;
          this.handlers.onSelfKicked?.(trailing ?? "");
        } else {
          this.handlers.onKick?.(victim);
        }
        break;
      }
      case "NICK": {
        const newNick = (trailing ?? params[0] ?? "").trim();
        if (!newNick) break;
        if (nick.toLowerCase() === (this.config?.nick ?? "").toLowerCase()) {
          this.config!.nick = newNick;
        }
        this.handlers.onNick?.(nick, newNick);
        break;
      }
      case "PRIVMSG": {
        const target = params[0] ?? "";
        const text = trailing ?? "";
        if (target.toLowerCase() === (this.config?.channel ?? "").toLowerCase()) {
          this.handlers.onChannelMessage?.(nick, text);
        } else if (target.toLowerCase() === (this.config?.nick ?? "").toLowerCase()) {
          this.handlers.onPrivateMessage?.(nick, text);
        }
        break;
      }
      case "NOTICE":
        this.handlers.onNotice?.(trailing ?? params.join(" "));
        break;
      case "ERROR":
        this.handlers.onDisconnected?.(trailing ?? "server error");
        break;
      default:
        break;
    }
  }

  private joinChannel(): void {
    if (!this.config) return;
    const { channel, key } = this.config;
    this.sendRaw(key && key.trim() ? `JOIN ${channel} ${key.trim()}` : `JOIN ${channel}`);
  }
}

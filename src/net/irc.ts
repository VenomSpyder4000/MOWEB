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
  /** Web-only companion channel for sprite transforms. */
  companionChannel?: string;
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
  onCompanionMessage?: (nick: string, text: string) => void;
  onCompanionJoin?: (nick: string) => void;
  onCompanionPart?: (nick: string) => void;
  onCompanionQuit?: (nick: string) => void;
  onCompanionNames?: (nicks: string[]) => void;
  onCompanionNick?: (oldNick: string, newNick: string) => void;
  onCompanionReady?: () => void;
  onCompanionRejected?: (reason: string) => void;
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
  private companionJoined = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private trySubprotocol = true;
  private subprotocolFallbackDone = false;
  private buffer = "";
  /** Invalidates callbacks from sockets replaced by a reconnect. */
  private generation = 0;
  /** Suppresses the same channel frame delivered twice by a proxy/history replay. */
  private lastChannelMessage = { key: "", at: 0 };
  private lastCompanionMessage = { key: "", at: 0 };
  private static readonly DUPLICATE_WINDOW_MS = 500;

  setHandlers(handlers: IRCHandlers): void {
    this.handlers = handlers;
  }

  connect(config: IRCConfig): void {
    this.config = { ...config };
    this.manualClose = false;
    this.hasJoined = false;
    this.companionJoined = false;
    this.reconnectAttempt = 0;
    this.trySubprotocol = true;
    this.subprotocolFallbackDone = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.openSocket();
  }

  disconnect(): void {
    this.manualClose = true;
    this.hasJoined = false;
    this.companionJoined = false;
    this.generation++;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    ws?.close();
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

  get companionChannel(): string {
    return this.config?.companionChannel ?? "";
  }

  /** True after the server confirmed our JOIN to the companion channel. */
  get hasCompanion(): boolean {
    return this.companionJoined;
  }

  sendPayload(payload: string): void {
    this.sendRaw(`PRIVMSG ${this.channel} :${payload}`);
  }

  /** Send a web-only transform line. Silently no-op until the companion JOIN succeeds. */
  sendCompanion(payload: string): boolean {
    if (!this.companionChannel || !this.companionJoined) return false;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.sendRaw(`PRIVMSG ${this.companionChannel} :${payload}`);
    return true;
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
    // A reconnect can race the close event of an older socket. Invalidate the
    // old callbacks and close it before replacing it, otherwise both sockets can
    // keep delivering channel frames and every remote message appears twice.
    const previous = this.ws;
    const generation = ++this.generation;
    this.ws = null;
    this.buffer = "";
    this.hasJoined = false;
    this.companionJoined = false;
    this.lastChannelMessage = { key: "", at: 0 };
    this.lastCompanionMessage = { key: "", at: 0 };
    if (previous) {
      previous.onopen = null;
      previous.onmessage = null;
      previous.onerror = null;
      previous.onclose = null;
      try {
        previous.close();
      } catch {
        // Already closed.
      }
    }

    let ws: WebSocket;
    try {
      ws = this.trySubprotocol ? new WebSocket(url, ["text.ircv3.net"]) : new WebSocket(url);
    } catch (err) {
      this.handlers.onError?.(`Bad WebSocket URL: ${String(err)}`);
      return;
    }
    this.ws = ws;
    let opened = false;

    ws.onopen = () => {
      if (generation !== this.generation) return;
      opened = true;
      this.reconnectAttempt = 0;
      this.handlers.onSocketOpen?.();
      this.register();
    };

    ws.onmessage = (ev) => {
      if (generation !== this.generation) return;
      const data = typeof ev.data === "string" ? ev.data : "";
      this.consume(data);
    };

    ws.onerror = () => {
      // Do not spam; close handler decides whether to reconnect.
    };

    ws.onclose = (ev) => {
      if (generation !== this.generation) return;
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
        const channel = (params.find((part) => part.startsWith("#")) ?? "").toLowerCase();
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
        const unique = [...new Set(nicks)];
        if (channel === (this.config?.channel ?? "").toLowerCase()) {
          this.handlers.onNames?.(unique);
        } else if (channel === (this.config?.companionChannel ?? "").toLowerCase()) {
          this.handlers.onCompanionNames?.(unique);
        }
        break;
      }
      case "403":
      case "405":
      case "471":
      case "473":
      case "474":
      case "475": {
        const channel = (params.find((part) => part.startsWith("#")) ?? "").toLowerCase();
        if (channel && channel === (this.config?.companionChannel ?? "").toLowerCase()) {
          this.companionJoined = false;
          this.handlers.onCompanionRejected?.(trailing ?? params.join(" "));
        }
        break;
      }
      case "JOIN": {
        const channel = (trailing ?? params[0] ?? "").toLowerCase();
        const main = (this.config?.channel ?? "").toLowerCase();
        const companion = (this.config?.companionChannel ?? "").toLowerCase();
        if (channel === main) {
          if (nick === this.config?.nick) {
            if (!this.hasJoined) {
              this.hasJoined = true;
              this.joinCompanion();
              this.handlers.onJoined?.();
            }
          } else {
            this.handlers.onJoin?.(nick);
          }
        } else if (channel === companion) {
          if (nick === this.config?.nick) {
            if (!this.companionJoined) {
              this.companionJoined = true;
              this.handlers.onCompanionReady?.();
            }
          } else {
            this.handlers.onCompanionJoin?.(nick);
          }
        }
        break;
      }
      case "PART": {
        const channel = (params[0] ?? "").toLowerCase();
        const main = (this.config?.channel ?? "").toLowerCase();
        const companion = (this.config?.companionChannel ?? "").toLowerCase();
        if (channel === main) {
          this.handlers.onPart?.(nick);
        } else if (channel === companion) {
          if (nick.toLowerCase() === (this.config?.nick ?? "").toLowerCase()) {
            this.companionJoined = false;
            this.handlers.onCompanionRejected?.(trailing ?? "left companion channel");
          } else {
            this.handlers.onCompanionPart?.(nick);
          }
        }
        break;
      }
      case "QUIT":
        this.handlers.onQuit?.(nick);
        this.handlers.onCompanionQuit?.(nick);
        break;
      case "KICK": {
        const channel = (params[0] ?? "").toLowerCase();
        const main = (this.config?.channel ?? "").toLowerCase();
        const companion = (this.config?.companionChannel ?? "").toLowerCase();
        const victim = params[1] ?? nick;
        const self = victim.toLowerCase() === (this.config?.nick ?? "").toLowerCase();
        if (channel === main) {
          if (self) {
            this.hasJoined = false;
            this.handlers.onSelfKicked?.(trailing ?? "");
          } else {
            this.handlers.onKick?.(victim);
          }
        } else if (channel === companion) {
          if (self) {
            this.companionJoined = false;
            this.handlers.onCompanionRejected?.(trailing ?? "kicked from companion channel");
          } else {
            this.handlers.onCompanionPart?.(victim);
          }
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
        this.handlers.onCompanionNick?.(nick, newNick);
        break;
      }
      case "PRIVMSG": {
        const target = params[0] ?? "";
        const text = trailing ?? "";
        if (target.toLowerCase() === (this.config?.channel ?? "").toLowerCase()) {
          // Some IRC-over-WebSocket proxies replay the last frame, or a stale
          // socket can survive a reconnect. Drop an identical frame from the
          // same sender inside a short window so it is shown only once.
          const key = `${nick.toLowerCase()}\u0000${text}`;
          const now = Date.now();
          if (
            key === this.lastChannelMessage.key &&
            now - this.lastChannelMessage.at < IRCClient.DUPLICATE_WINDOW_MS
          ) {
            break;
          }
          this.lastChannelMessage = { key, at: now };
          this.handlers.onChannelMessage?.(nick, text);
        } else if (target.toLowerCase() === (this.config?.companionChannel ?? "").toLowerCase()) {
          if (this.companionChannel === "") break;
          const key = `${nick.toLowerCase()}\u0000${text}`;
          const now = Date.now();
          if (
            key === this.lastCompanionMessage.key &&
            now - this.lastCompanionMessage.at < IRCClient.DUPLICATE_WINDOW_MS
          ) {
            break;
          }
          this.lastCompanionMessage = { key, at: now };
          this.handlers.onCompanionMessage?.(nick, text);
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

  private joinCompanion(): void {
    if (!this.config?.companionChannel || this.companionJoined) return;
    this.sendRaw(`JOIN ${this.config.companionChannel}`);
  }
}

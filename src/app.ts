import type { MOEvent, ChatEvent, IconEvent, ColorName, TransformEvent } from "./protocol/types";
import { COLOR_IDS, COLOR_NAMES, POSITIONS } from "./protocol/types";
import { parseCompanionMessage, parseMessage } from "./protocol/parse";
import {
  serializeChatFitted,
  serializeIcon,
  serializeCharacter,
  serializeLocation,
  serializeOOC,
  serializeLOOC,
  serializeMusic,
  serializeRoll,
  serializeItem,
  serializeClear,
  serializeChoice,
  serializeChoiceAnswer,
  serializeTransform,
  payloadFits,
  trimToBytes,
} from "./protocol/serialize";
import { splitChoiceOptions } from "./protocol/escape";
import { rollDice } from "./protocol/dice";
import type { CharacterMeta, Manifest, MusicSection, MusicTrack, SpriteRef } from "./core/assets";
import { AssetManager } from "./core/assets";
import type { Settings } from "./core/settings";
import { SettingsStore, companionChannel, getSpriteTransform } from "./core/settings";
import {
  clampTransform,
  identityTransform,
  isIdentityTransform,
  REMOTE_TRANSFORM_LIMITS,
  type SpriteTransform,
} from "./core/transform";
import { AudioManager } from "./core/audio";
import { IRCClient } from "./net/irc";

export const SELF = "__self__";

export interface UserState {
  username: string;
  character: string | null;
  location: string | null;
  sublocation: string;
  position: string;
  currentSprite: string;
  spriteOption: number;
  dance: boolean;
  muted: boolean;
  hasChoicePopup: boolean;
}

export interface LocalState extends UserState {
  chosenSprite: string;
  chosenSublocation: string;
  chosenPosition: string;
  chosenOption: number;
  pendingColor: ColorName;
  pendingSfx: string | null;
}

export interface LogEntry {
  username: string;
  text: string;
  colorId?: number;
  system?: boolean;
  own?: boolean;
}

export interface OOCEntry {
  sender: string;
  text: string;
  looc: boolean;
  own: boolean;
  system?: boolean;
}

export interface InventoryItem {
  name: string;
  description: string;
  imageLink: string;
  owner: string;
}

export interface PMMessage {
  from: string;
  text: string;
  ts: number;
}

export interface ChoicePrompt {
  sender: string;
  text: string;
  options: string[];
  users: string[];
  everyone: boolean;
}

export interface DLCItem {
  name: string;
  link: string;
  version: string;
}

export interface SceneSlotModel {
  ref: SpriteRef;
  flip: boolean;
  username: string;
  transform?: SpriteTransform;
}

export interface SceneModel {
  location: string;
  sublocation: string;
  background: string;
  foreground: string | null;
  left: SceneSlotModel | null;
  center: SceneSlotModel | null;
  right: SceneSlotModel | null;
  overlay: SceneSlotModel | null;
  cg: SpriteRef | null;
}

export interface DisplayTextOptions {
  username: string;
  displayName: string;
  content: string;
  colorId: number;
  instantText: boolean;
  speed: number;
  transparency: number;
  suppressRainbow: boolean;
  rpgMode: boolean;
}

export interface UIHooks {
  isTextboxDisplaying(): boolean;
  isCurrentSpeaker(username: string): boolean;
  log(entry: LogEntry): void;
  ooc(entry: OOCEntry): void;
  usersChanged(): void;
  localChanged(): void;
  sceneChanged(model: SceneModel): void;
  displayText(opts: DisplayTextOptions): void;
  clearTextbox(): void;
  playing(label: string): void;
  status(state: "connecting" | "connected" | "reconnecting" | "disconnected", detail?: string): void;
  loggedOut(message?: string): void;
  notifyMention(sender: string): void;
  notifyPM(nick: string): void;
  notifyOOC(): void;
  pmChanged(): void;
  itemReceived(item: InventoryItem): void;
  choice(prompt: ChoicePrompt): void;
  toast(message: string, kind?: "info" | "error"): void;
  dlcChanged(): void;
  iconsChanged(): void;
  musicListChanged(sections: MusicSection[]): void;
  musicState(playing: boolean): void;
  connected(): void;
  disconnected(): void;
}

interface SlotKey {
  location: string;
  sublocation: string;
}
interface SlotLists {
  left: string[];
  center: string[];
  right: string[];
  overlay: string[];
}

interface Queued {
  event: MOEvent;
}

const POSITION_SET = new Set<string>(POSITIONS);

export class App {
  readonly settingsStore = new SettingsStore();
  readonly assets = new AssetManager();
  readonly audio = new AudioManager();
  readonly irc = new IRCClient();

  hooks!: UIHooks;
  manifest!: Manifest;
  users = new Map<string, UserState>();
  local: LocalState | null = null;
  scene: { location: string; sublocation: string } | null = null;
  conversations = new Map<string, PMMessage[]>();
  inventory: InventoryItem[] = [];
  dlc = new Map<string, DLCItem>();
  musicSections: MusicSection[] = [];
  activeChoice: ChoicePrompt | null = null;
  connected = false;
  loginCharacter = "RedHerring";
  loginLocation = "Hakuryou";
  /** Pending transform while the local edit overlay is open (not persisted yet). */
  editTransform: { character: string; transform: SpriteTransform } | null = null;
  /** Web-client-only transforms received from other users. Memory only. */
  remoteTransforms = new Map<string, { character: string; transform: SpriteTransform }>();

  private companionUsers = new Set<string>();
  private pendingRemoteTransforms = new Map<string, { event: TransformEvent; at: number }>();
  private companionUnavailable = false;
  private transformSendTimes: number[] = [];
  private transformQueue: { payload: string; live: boolean }[] = [];
  private transformTimer: number | null = null;
  private companionResendTimer: number | null = null;
  private remoteRate = new Map<string, { at: number; count: number }>();
  private remoteRenderScheduled = false;

  private charMetas = new Map<string, CharacterMeta>();
  private slots = new Map<string, SlotLists>();
  private queue: Queued[] = [];
  private processing = false;
  private queueTimer: number | null = null;
  private renderToken = 0;
  private lastOOCNotification = 0;
  private lastNullpost = 0;
  private connectingTimer: number | null = null;
  private connecting = false;

  get settings(): Settings {
    return this.settingsStore.value;
  }

  async init(hooks: UIHooks): Promise<void> {
    this.hooks = hooks;
    this.manifest = await this.assets.init();
    this.audio.setSoundResolver((name) => this.assets.soundUrl(name));
    await Promise.all([this.assets.character("RedHerring"), this.assets.character("Narrator")]);
    this.musicSections = await this.assets.musicList();
    this.inventory = this.loadInventory();
    this.applyVolumes();
    this.settingsStore.onChange(() => {
      this.applyVolumes();
      void this.rerenderScene();
    });
    this.irc.setHandlers({
      onSocketOpen: () => this.hooks.status("connecting", "Connected to the gateway, registering…"),
      onRegistered: () => this.hooks.status("connecting", "Registering and joining the channel…"),
      onJoined: () => this.onJoined(),
      onChannelMessage: (nick, text) => this.onChannelMessage(nick, text),
      onPrivateMessage: (nick, text) => this.onPrivateMessage(nick, text),
      onJoin: (nick) => this.onJoin(nick),
      onPart: (nick) => this.onLeave(nick),
      onQuit: (nick) => this.onLeave(nick),
      onKick: (nick) => this.onLeave(nick),
      onSelfKicked: (reason) =>
        this.disconnect(reason ? `You were kicked from ${this.irc.channel}: ${reason}` : "You were kicked from the channel."),
      onNick: (oldNick, newNick) => this.onNickChange(oldNick, newNick),
      onNames: (nicks) => this.onNames(nicks),
      onCompanionMessage: (nick, text) => this.onCompanionMessage(nick, text),
      onCompanionJoin: (nick) => this.onCompanionJoin(nick),
      onCompanionPart: (nick) => this.onCompanionLeave(nick),
      onCompanionQuit: (nick) => this.onCompanionLeave(nick),
      onCompanionNames: (nicks) => this.onCompanionNames(nicks),
      onCompanionNick: (oldNick, newNick) => this.onCompanionNickChange(oldNick, newNick),
      onCompanionReady: () => this.onCompanionReady(),
      onCompanionRejected: (reason) => this.onCompanionRejected(reason),
      onNickInUse: (nick) => this.hooks.toast(`Username ${nick} is already in use. Pick another name.`, "error"),
      onSelfNick: (nick) => this.onSelfNick(nick),
      onNotice: (text) => {
        if (text && !/^[\s*]*$/.test(text)) this.hooks.log({ username: "server", text, system: true });
      },
      onDisconnected: (reason) => {
        this.connected = false;
        this.connecting = false;
        this.users.clear();
        this.slots.clear();
        this.queue = [];
        this.remoteTransforms.clear();
        this.pendingRemoteTransforms.clear();
        this.companionUsers.clear();
        this.editTransform = null;
        this.clearTransformQueue();
        this.lastNullpost = 0;
        this.hooks.usersChanged();
        this.hooks.disconnected();
        this.hooks.status("disconnected", reason);
        void this.rerenderScene();
      },
      onReconnecting: (attempt, delay) => {
        this.connected = false;
        this.hooks.status("reconnecting", `Reconnecting in ${Math.round(delay / 1000)}s (attempt ${attempt})…`);
      },
      onError: (message) => this.hooks.toast(message, "error"),
    });
    this.queueTimer = window.setInterval(() => this.tick(), 16);
    this.hooks.musicListChanged(this.musicSections);
    this.hooks.dlcChanged();
  }

  destroy(): void {
    if (this.queueTimer !== null) window.clearInterval(this.queueTimer);
    this.irc.disconnect();
  }

  // ---------------------------------------------------------------- login

  validateUsername(name: string): string | null {
    if (!name) return "Enter a username.";
    if (name.length > 16) return "Username is too long (max 16 characters).";
    if (!/^[a-z_\d][a-z_\d-]+$/i.test(name)) return "Invalid username.";
    return null;
  }

  async login(username: string): Promise<void> {
    if (this.connected || this.connecting) return;
    const err = this.validateUsername(username);
    if (err) {
      this.hooks.toast(err, "error");
      return;
    }
    const channel = this.settings.channel;
    if (!channel.startsWith("#")) {
      this.hooks.toast("Channel must start with #.", "error");
      return;
    }
    if (!this.settings.ws_url) {
      this.hooks.toast("Set a WebSocket URL in Choose server first.", "error");
      return;
    }
    this.settingsStore.set("last_username", username);
    this.loginCharacter = this.settings.last_character || "RedHerring";
    if (!this.assets.characterEntry(this.loginCharacter)) this.loginCharacter = "RedHerring";
    this.loginLocation = this.assets.hasLocation(this.settings.last_location)
      ? this.settings.last_location
      : "Hakuryou";

    this.audio.unlock();
    this.connecting = true;
    this.companionUnavailable = false;
    this.companionUsers.clear();
    this.remoteTransforms.clear();
    this.pendingRemoteTransforms.clear();
    this.clearTransformQueue();
    this.hooks.status("connecting", "Connecting to IRC…");
    this.irc.connect({
      url: this.settings.ws_url,
      nick: username,
      channel,
      companionChannel: companionChannel(channel),
      key: this.settings.password,
      realname: "Mystery Online Web",
    });
    if (this.connectingTimer !== null) window.clearTimeout(this.connectingTimer);
    this.connectingTimer = window.setTimeout(() => {
      if (!this.connected) this.hooks.status("connecting", "Still connecting… check the gateway and channel.");
    }, 12_000);
  }

  async chooseLoginCharacter(name: string): Promise<void> {
    if (!this.assets.characterEntry(name)) return;
    this.loginCharacter = name;
    this.settingsStore.set("last_character", name);
    this.hooks.localChanged();
  }

  async onJoined(): Promise<void> {
    if (this.connected) return;
    this.connected = true;
    this.connecting = false;
    if (this.connectingTimer !== null) window.clearTimeout(this.connectingTimer);
    this.audio.playGeneral("login");
    this.irc.sendMode(this.irc.nick, "-R");
    if (this.local) {
      // Reconnect: keep the character, sprite, position, flip, dance and pending choices.
      const local = this.local;
      local.username = this.irc.nick || local.username;
      const charName =
        local.character && this.assets.characterEntry(local.character) ? local.character : this.loginCharacter;
      const meta = await this.assets.character(charName);
      this.charMetas.set(meta.name, meta);
      local.character = meta.name;
      let locationName = local.location;
      if (!locationName || !this.assets.hasLocation(locationName)) {
        locationName = this.assets.hasLocation(this.loginLocation) ? this.loginLocation : "Hakuryou";
        local.location = locationName;
      }
      const location = this.assets.location(locationName);
      if (location && !location.subs.includes(local.chosenSublocation)) {
        local.chosenSublocation = this.assets.firstSublocation(locationName, this.settings.last_sublocation);
      }
      if (!POSITION_SET.has(local.chosenPosition)) local.chosenPosition = "center";
      if (!meta.sprites.regions[local.chosenSprite]) {
        const firstSprite = this.assets.spriteNames(meta)[0] ?? "4";
        local.chosenSprite = firstSprite;
        local.currentSprite = firstSprite;
      }
    } else {
      await this.initLocalUser();
    }
    this.hooks.connected();
    this.hooks.status("connected");
    this.hooks.localChanged();
    this.hooks.iconsChanged();
    this.hooks.usersChanged();
    this.hooks.log({ username: "", text: `You joined ${this.irc.channel} as ${this.local!.username}.`, system: true });
    // Announce location and character; other clients answer with their state.
    this.broadcast(serializeLocation(this.local!.location!));
    this.broadcast(
      serializeCharacter(this.local!.character!, this.localMeta()?.link ?? "", this.localMeta()?.version ?? ""),
    );
    // Announce the current sprite too, so existing users do not show the fallback until we speak.
    this.sendNullpost();
    // If the companion JOIN raced local initialization, send our framing now.
    this.publishCurrentTransform();
    void this.rerenderScene();
  }

  private async initLocalUser(): Promise<void> {
    const username = this.irc.nick || this.settings.last_username;
    const char = this.assets.characterEntry(this.loginCharacter) ? this.loginCharacter : "RedHerring";
    const meta = await this.assets.character(char);
    this.charMetas.set(meta.name, meta);
    const location = this.assets.hasLocation(this.loginLocation) ? this.loginLocation : "Hakuryou";
    const sub = this.assets.firstSublocation(location, this.settings.last_sublocation);
    const firstSprite = this.assets.spriteNames(meta)[0] ?? "4";
    this.local = {
      username,
      character: meta.name,
      location,
      sublocation: sub,
      position: "center",
      currentSprite: firstSprite,
      spriteOption: -1,
      dance: false,
      muted: false,
      hasChoicePopup: false,
      chosenSprite: firstSprite,
      chosenSublocation: sub,
      chosenPosition: "center",
      chosenOption: -1,
      pendingColor: "normal",
      pendingSfx: null,
    };
    this.scene = { location, sublocation: sub };
    this.settingsStore.set("last_location", location);
    this.settingsStore.set("last_character", meta.name);
  }

  // ------------------------------------------------------------- messages

  private onChannelMessage(nick: string, text: string): void {
    // IRC servers echo our own PRIVMSG back to us. Local sends are already
    // enqueued with the SELF sender, so treating the echo as a remote user
    // creates a duplicate copy of ourselves with stale sprite state.
    const self = this.local?.username ?? this.irc.nick;
    if (self && nick.toLowerCase() === self.toLowerCase()) return;
    const event = parseMessage(text, nick);
    this.queue.push({ event });
  }

  private onPrivateMessage(nick: string, text: string): void {
    if (this.users.get(nick)?.muted) return;
    this.addConversationMessage(nick, { from: nick, text, ts: Date.now() });
    this.hooks.pmChanged();
    this.hooks.notifyPM(nick);
  }

  private tick(): void {
    if (this.processing || !this.queue.length) return;
    const head = this.queue[0];
    if (head.event.type === "chat" && this.hooks.isTextboxDisplaying()) return;
    this.queue.shift();
    this.processing = true;
    void this.execute(head.event)
      .catch((err) => {
        console.warn("MO message failed", err);
        this.hooks.log({ username: "", text: `Message failed: ${String(err)}`, system: true });
      })
      .finally(() => {
        this.processing = false;
      });
  }

  private async execute(event: MOEvent): Promise<void> {
    switch (event.type) {
      case "chat":
        return this.executeChat(event);
      case "icon":
        return this.executeIcon(event);
      case "character":
        return this.executeCharacter(event);
      case "location":
        return this.executeLocation(event);
      case "ooc":
        return this.executeOOC(event);
      case "looc":
        return this.executeLOOC(event);
      case "music":
        return this.executeMusic(event);
      case "roll":
        return this.executeRoll(event);
      case "item":
        return this.executeItem(event);
      case "clear":
        return this.executeClear(event);
      case "choice":
        return this.executeChoice(event);
      case "choiceAnswer":
        return this.executeChoiceAnswer(event);
    }
  }

  private resolveSender(sender: string): UserState | null {
    if (sender === SELF) return this.local;
    return this.users.get(sender) ?? null;
  }

  private senderName(sender: string): string {
    return sender === SELF ? (this.local?.username ?? "You") : sender;
  }

  private async executeChat(e: ChatEvent): Promise<void> {
    let user = this.resolveSender(e.sender);
    if (!user) {
      user = this.ensureUser(e.sender, true);
      this.handshake(e.sender);
    }
    const exists = await this.assets.hasCharacter(e.character);
    const meta = await this.assets.character(e.character);
    this.charMetas.set(meta.name, meta);
    user.location = e.location;
    user.sublocation = this.sublocationFor(e.location, e.sublocation);
    user.position = POSITION_SET.has(e.position) ? e.position : "center";
    if (!exists) {
      user.character = "RedHerring";
      user.currentSprite = "4";
    } else {
      user.character = meta.name;
      user.currentSprite = meta.sprites.regions[e.sprite] ? e.sprite : "4";
    }
    if (e.sender !== SELF) this.pruneRemoteTransform(user);

    const inMyLocation = !!this.local && e.location === this.local.location;
    if (inMyLocation && !user.muted) {
      const option = Number.parseInt(e.spriteOption, 10);
      if (!Number.isFinite(option)) return;
      user.spriteOption = option;
      this.applyDance(user, option);
      this.scene = { location: e.location, sublocation: user.sublocation };
      this.placeUser(user);
      await this.rerenderScene();

      const colorId = Number.parseInt(e.colorId, 10);
      if (!Number.isFinite(colorId) || colorId < 0 || colorId >= COLOR_IDS.length) return;
      if (e.sfx) this.audio.playSfx(e.sfx);

      const displayName = meta.display || user.username;
      this.hooks.displayText({
        username: user.username,
        displayName,
        content: e.content,
        colorId,
        instantText: this.settings.instant_text,
        speed: this.settings.textbox_speed,
        transparency: this.settings.textbox_transparency,
        suppressRainbow: this.settings.suppress_rainbow,
        rpgMode: this.settings.rpg_mode,
      });
      this.hooks.log({
        username: user.username,
        text: e.content,
        colorId,
        own: e.sender === SELF,
      });
      if (e.sender !== SELF) this.checkMention(e.content, user.username);
      if (e.sender === SELF) this.hooks.localChanged();
    } else {
      this.updateSlotsForUser(user);
    }
    this.hooks.usersChanged();
  }

  private async executeIcon(e: IconEvent): Promise<void> {
    let user = this.resolveSender(e.sender);
    if (!user) {
      user = this.ensureUser(e.sender, true);
      this.handshake(e.sender);
    }
    const exists = await this.assets.hasCharacter(e.character);
    const meta = await this.assets.character(e.character);
    this.charMetas.set(meta.name, meta);
    user.location = e.location;
    user.sublocation = this.sublocationFor(e.location, e.sublocation);
    user.position = POSITION_SET.has(e.position) ? e.position : "center";
    if (!exists || !meta.sprites.regions[e.sprite]) {
      user.character = "RedHerring";
      user.currentSprite = "4";
    } else {
      user.character = meta.name;
      user.currentSprite = e.sprite;
    }
    if (e.sender !== SELF) this.pruneRemoteTransform(user);
    user.dance = e.dance;

    const inMyLocation = !!this.local && e.location === this.local.location;
    if (inMyLocation && !user.muted) {
      const option = Number.parseInt(e.spriteOption, 10);
      if (!Number.isFinite(option)) return;
      const resolved = await this.assets.resolveSprite(user.character!, user.currentSprite, this.settings);
      if (resolved.cg) return; // No nullposting CGs.
      user.spriteOption = option;
      this.applyDance(user, option);
      this.placeUser(user);
      await this.rerenderScene();
    } else {
      this.updateSlotsForUser(user);
    }
    this.hooks.usersChanged();
  }

  /**
   * Dance mirrors the sender's flip onto every other dancing user in the same
   * sublocation. The desktop client does this for every sprite update, so chat
   * messages dance too, and the sender sees the other dancers flip as well.
   */
  private applyDance(sender: UserState, option: number): void {
    if (!this.local || !sender.dance) return;
    const flip = option === 0 ? 0 : 1;
    const dancers = [...this.users.values()];
    if (this.local.username !== sender.username) dancers.push(this.local);
    const seen = new Set<string>();

    for (const user of dancers) {
      if (seen.has(user.username)) continue;
      seen.add(user.username);
      if (user.username === sender.username) continue;
      if (!user.dance) continue;
      if (user.location !== sender.location || user.sublocation !== sender.sublocation) continue;
      user.spriteOption = flip;
      if (user === this.local) {
        this.local.chosenOption = flip;
        this.hooks.localChanged();
      }
    }
  }

  private async executeCharacter(e: MOEvent & { type: "character" }): Promise<void> {
    const isSelf = e.sender === SELF;
    const user = this.resolveSender(e.sender) ?? this.ensureUser(e.sender, false);
    if (isSelf) {
      this.hooks.usersChanged();
      return;
    }
    const exists = await this.assets.hasCharacter(e.character);
    const meta = exists ? await this.assets.character(e.character) : await this.assets.character("RedHerring");
    user.character = meta.name;
    if (!exists) {
      user.currentSprite = "4";
    } else if (!meta.sprites.regions[user.currentSprite]) {
      // A character change makes the old character's sprite names invalid.
      user.currentSprite = this.assets.spriteNames(meta)[0] ?? "4";
    }
    this.pruneRemoteTransform(user);
    this.removeUserFromSlots(user.username);
    this.updateSlotsForUser(user);
    this.maybeAddDLC(e.character, e.link, e.version, exists);
    this.hooks.usersChanged();
    await this.rerenderScene();
  }

  private async executeLocation(e: MOEvent & { type: "location" }): Promise<void> {
    const user = this.resolveSender(e.sender) ?? this.ensureUser(e.sender, false);
    const old = user.location;
    user.location = this.assets.hasLocation(e.location) ? e.location : e.location;
    user.sublocation = this.assets.firstSublocation(e.location, this.settings.last_sublocation);
    if (old && old !== e.location) {
      this.hooks.log({ username: user.username, text: `moved to ${e.location}.`, system: true });
    }
    this.removeUserFromSlots(user.username);
    this.updateSlotsForUser(user);
    this.hooks.usersChanged();
    await this.rerenderScene();
  }

  private executeOOC(e: MOEvent & { type: "ooc" }): void {
    const own = e.sender === SELF;
    this.hooks.ooc({ sender: own ? (this.local?.username ?? "You") : e.sender, text: e.content, looc: false, own });
    if (!own) this.notifyOOC();
  }

  private executeLOOC(e: MOEvent & { type: "looc" }): void {
    const user = this.resolveSender(e.sender);
    if (!this.local || e.location !== this.local.location) return;
    if (user?.muted) return;
    const own = e.sender === SELF;
    this.hooks.ooc({ sender: own ? (this.local.username ?? "You") : e.sender, text: e.content, looc: true, own });
    if (!own) this.notifyOOC();
  }

  private executeMusic(e: MOEvent & { type: "music" }): void {
    const own = e.sender === SELF;
    const user = this.resolveSender(e.sender);
    if (!own && (!user || !this.local || user.location !== this.local.location)) return;
    if (!e.track && !e.url) return;
    if (e.track === "stop") {
      this.audio.music.stop();
      this.hooks.playing("");
      this.hooks.musicState(false);
      this.hooks.log({ username: own ? "You" : e.sender, text: "stopped the music.", system: true });
      return;
    }
    if (!e.url) return;
    this.hooks.log({ username: own ? "You" : e.sender, text: "changed the music.", system: true });
    if (!this.settings.download_music) return;
    const label = e.track && e.track !== "Hidden track" ? e.track : "URL Track";
    void this.audio.music.play(label, e.url).then(() => {
      this.hooks.playing(label);
      this.hooks.musicState(true);
    });
  }

  private executeRoll(e: MOEvent & { type: "roll" }): void {
    const own = e.sender === SELF;
    const user = this.resolveSender(e.sender);
    if (!own && (!user || !this.local || user.location !== this.local.location)) return;
    this.hooks.log({ username: own ? "You" : e.sender, text: `rolled ${e.result}.`, system: false });
  }

  private executeItem(e: MOEvent & { type: "item" }): void {
    const own = e.sender === SELF;
    const user = this.resolveSender(e.sender);
    if (!own && (!user || !this.local || user.location !== this.local.location)) return;
    const item: InventoryItem = {
      name: e.name,
      description: e.description,
      imageLink: e.imageLink,
      owner: e.owner || (own ? this.local?.username ?? "" : e.sender),
    };
    const idx = this.inventory.findIndex((i) => i.name === item.name);
    if (idx >= 0) this.inventory[idx] = item;
    else this.inventory.push(item);
    this.saveInventory();
    this.audio.playGeneral("takethat");
    this.hooks.itemReceived(item);
    this.hooks.log({
      username: own ? "You" : e.sender,
      text: own ? `presented ${item.name}.` : `presented ${item.name} and it was added to your inventory.`,
      system: true,
    });
  }

  private executeClear(e: MOEvent & { type: "clear" }): void {
    if (!this.local || e.location !== this.local.location) return;
    this.hooks.clearTextbox();
  }

  private executeChoice(e: MOEvent & { type: "choice" }): void {
    const own = e.sender === SELF;
    const user = this.resolveSender(e.sender);
    if (!own && user?.location && this.local && user.location !== this.local.location) return;
    const display = own ? (this.local?.username ?? "You") : e.sender;
    const targetLabel = e.everyone ? "everyone" : e.users.join(", ");
    this.hooks.log({ username: display, text: `gave ${targetLabel} a choice.`, system: true });
    if (own) return;

    const targeted = e.everyone || e.users.includes(this.local?.username ?? "");
    if (!targeted) return;
    // A client can only show one choice at a time. Reply Busy instead of replacing it.
    if (this.local?.hasChoicePopup || this.activeChoice) {
      this.sendChoiceAnswer(e.sender, "Busy", "");
      return;
    }
    this.activeChoice = { ...e };
    if (this.local) this.local.hasChoicePopup = true;
    const prompt = this.activeChoice;
    this.hooks.choice(prompt);
  }

  private executeChoiceAnswer(e: MOEvent & { type: "choiceAnswer" }): void {
    const own = e.sender === SELF;
    if (own) return;
    if (e.whisper === "Busy") {
      this.hooks.log({ username: e.sender, text: "was busy and didn't receive the question.", system: true });
    } else if (e.whisper === "Refused") {
      this.hooks.log({ username: e.sender, text: "refused to answer.", system: true });
    } else if (e.whisper === "True") {
      if (this.local?.username === e.questioner) {
        this.hooks.log({ username: e.sender, text: `whispered "${e.option}" to you.`, system: true });
      } else {
        this.hooks.log({ username: e.sender, text: "whispered the answer.", system: true });
      }
    }
  }

  // ------------------------------------------------------------- presence

  private ensureUser(nick: string, announce: boolean): UserState {
    let user = this.users.get(nick);
    if (!user) {
      user = {
        username: nick,
        character: null,
        location: null,
        sublocation: "Missingno",
        position: "center",
        currentSprite: "4",
        spriteOption: -1,
        dance: false,
        muted: false,
        hasChoicePopup: false,
      };
      this.users.set(nick, user);
      if (announce) this.hooks.log({ username: nick, text: "has joined.", system: true });
      this.hooks.usersChanged();
      this.promotePendingTransform(nick);
    }
    return user;
  }

  private handshake(nick: string): void {
    if (!this.connected || !this.local) return;
    this.broadcast(serializeLocation(this.local.location!));
    if (this.local.character) {
      this.broadcast(
        serializeCharacter(this.local.character, this.localMeta()?.link ?? "", this.localMeta()?.version ?? ""),
      );
      this.broadcast(this.buildIconPayload());
    }
  }

  private onJoin(nick: string): void {
    if (nick === this.local?.username) return;
    const known = this.users.has(nick);
    this.ensureUser(nick, false);
    if (!known) this.hooks.log({ username: nick, text: "has joined.", system: true });
    this.handshake(nick);
    // Also cover the case where the companion JOIN races ahead of the main
    // channel state on the joiner's side.
    this.scheduleCompanionResend();
    this.hooks.usersChanged();
  }

  private onLeave(nick: string): void {
    if (!this.users.has(nick)) return;
    this.users.delete(nick);
    this.remoteTransforms.delete(nick.toLowerCase());
    this.pendingRemoteTransforms.delete(nick.toLowerCase());
    this.companionUsers.delete(nick.toLowerCase());
    this.removeUserFromSlots(nick);
    this.hooks.log({ username: nick, text: "has disconnected.", system: true });
    this.hooks.usersChanged();
    void this.rerenderScene();
  }

  private onNickChange(oldNick: string, newNick: string): void {
    if (!newNick) return;
    if (oldNick === this.local?.username) {
      this.local.username = newNick;
      this.hooks.localChanged();
      this.publishCurrentTransform();
    }
    const user = this.users.get(oldNick);
    if (user) {
      this.users.delete(oldNick);
      user.username = newNick;
      this.users.set(newNick, user);
      for (const lists of this.slots.values()) {
        for (const key of ["left", "center", "right", "overlay"] as const) {
          lists[key] = lists[key].map((u) => (u === oldNick ? newNick : u));
        }
      }
      this.hooks.usersChanged();
    }
    const convo = this.conversations.get(oldNick);
    if (convo) {
      this.conversations.delete(oldNick);
      this.conversations.set(newNick, convo);
      this.hooks.pmChanged();
    }
  }

  private onSelfNick(nick: string): void {
    if (this.local) this.local.username = nick;
    this.hooks.localChanged();
    this.publishCurrentTransform();
  }

  private onNames(nicks: string[]): void {
    for (const nick of nicks) {
      if (nick === this.local?.username) continue;
      this.ensureUser(nick, false);
    }
    this.hooks.usersChanged();
  }

  // ---------------------------------------------------- web-only transforms

  private canSendCompanion(): boolean {
    return (
      this.connected &&
      this.irc.hasCompanion &&
      !this.companionUnavailable &&
      !!this.local?.character
    );
  }

  private canShareTransforms(force = false): boolean {
    return (
      this.canSendCompanion() &&
      !this.local?.muted &&
      (force || this.settings.share_transform)
    );
  }

  /** Queue one transform line, coalescing live drag updates and enforcing 10/s. */
  publishTransform(
    transform: SpriteTransform,
    character: string,
    live = false,
    identity = false,
    force = false,
  ): boolean {
    if (!this.canShareTransforms(force) || this.local?.character !== character) return false;
    const payload = serializeTransform(transform, character, live, identity);
    if (!payloadFits(payload, this.irc.companionChannel)) return false;

    if (live) {
      const oldestLive = this.transformQueue.findIndex((item) => item.live);
      if (oldestLive >= 0) this.transformQueue.splice(oldestLive, 1);
      if (this.transformQueue.length >= 20) this.transformQueue.shift();
    } else {
      // Apply/Cancel/Reset supersede any still-pending live frames.
      this.transformQueue = this.transformQueue.filter((item) => !item.live);
    }
    this.transformQueue.push({ payload, live });
    this.flushTransformQueue();
    return true;
  }

  private flushTransformQueue(): void {
    if (this.transformTimer !== null) return;
    if (!this.transformQueue.length) return;
    if (!this.canSendCompanion()) {
      this.transformQueue = [];
      return;
    }

    const now = performance.now();
    this.transformSendTimes = this.transformSendTimes.filter((at) => now - at < 1000);
    if (this.transformSendTimes.length >= 10) {
      const wait = Math.max(10, 1000 - (now - this.transformSendTimes[0]) + 1);
      this.transformTimer = window.setTimeout(() => {
        this.transformTimer = null;
        this.flushTransformQueue();
      }, wait);
      return;
    }

    const item = this.transformQueue.shift()!;
    this.transformSendTimes.push(now);
    if (!this.irc.sendCompanion(item.payload)) {
      this.transformQueue = [];
      return;
    }
    if (this.transformQueue.length) this.flushTransformQueue();
  }

  private clearTransformQueue(): void {
    this.transformQueue = [];
    if (this.transformTimer !== null) {
      window.clearTimeout(this.transformTimer);
      this.transformTimer = null;
    }
    if (this.companionResendTimer !== null) {
      window.clearTimeout(this.companionResendTimer);
      this.companionResendTimer = null;
    }
  }

  private publishCurrentTransform(force = false): void {
    const character = this.local?.character;
    if (!character) return;
    const transform = getSpriteTransform(this.settings, character);
    this.publishTransform(transform, character, false, isIdentityTransform(transform), force);
  }

  private publishCharacterTransform(character: string): void {
    const transform = getSpriteTransform(this.settings, character);
    this.publishTransform(transform, character, false, isIdentityTransform(transform));
  }

  private onCompanionReady(): void {
    this.companionUnavailable = false;
    // Reconnect / first join: tell the companion channel our current framing.
    this.publishCurrentTransform();
  }

  private onCompanionRejected(reason: string): void {
    if (!this.companionUnavailable) {
      console.debug(`[MOWEB] companion channel unavailable; sprite sharing disabled for this session: ${reason}`);
    }
    this.companionUnavailable = true;
    this.clearTransformQueue();
  }

  private onCompanionJoin(nick: string): void {
    if (!nick || nick.toLowerCase() === this.local?.username.toLowerCase()) return;
    this.companionUsers.add(nick.toLowerCase());
    const character = this.local?.character;
    if (!character) return;
    if (isIdentityTransform(getSpriteTransform(this.settings, character))) return;
    this.scheduleCompanionResend();
  }

  private onCompanionNames(nicks: string[]): void {
    const self = this.local?.username.toLowerCase();
    this.companionUsers = new Set(
      nicks.map((nick) => nick.toLowerCase()).filter((nick) => nick && nick !== self),
    );
    const character = this.local?.character;
    if (!character || this.companionUsers.size === 0) return;
    if (isIdentityTransform(getSpriteTransform(this.settings, character))) return;
    // Avoid a burst when several clients are already present.
    this.scheduleCompanionResend();
  }

  private scheduleCompanionResend(): void {
    if (this.companionResendTimer !== null || !this.canShareTransforms()) return;
    const currentCharacter = this.local?.character;
    if (!currentCharacter || isIdentityTransform(getSpriteTransform(this.settings, currentCharacter))) return;
    const delay = Math.floor(Math.random() * 501);
    this.companionResendTimer = window.setTimeout(() => {
      this.companionResendTimer = null;
      if (!this.canShareTransforms()) return;
      const character = this.local?.character;
      if (!character) return;
      const transform = getSpriteTransform(this.settings, character);
      if (isIdentityTransform(transform)) return;
      this.publishTransform(transform, character, false, false);
    }, delay);
  }

  private onCompanionLeave(nick: string): void {
    const key = nick.toLowerCase();
    this.companionUsers.delete(key);
    this.pendingRemoteTransforms.delete(key);
    if (!this.remoteTransforms.delete(key)) return;
    if (this.userIsOnStage(nick)) this.scheduleRemoteRender();
  }

  private onCompanionNickChange(oldNick: string, newNick: string): void {
    const oldKey = oldNick.toLowerCase();
    const newKey = newNick.toLowerCase();
    if (this.companionUsers.delete(oldKey)) this.companionUsers.add(newKey);
    const transform = this.remoteTransforms.get(oldKey);
    if (transform) {
      this.remoteTransforms.delete(oldKey);
      this.remoteTransforms.set(newKey, transform);
    }
    const pending = this.pendingRemoteTransforms.get(oldKey);
    if (pending) {
      this.pendingRemoteTransforms.delete(oldKey);
      this.pendingRemoteTransforms.set(newKey, pending);
    }
  }

  private remoteRateAllowed(nick: string): boolean {
    const key = nick.toLowerCase();
    const now = Date.now();
    const window = this.remoteRate.get(key);
    if (!window || now - window.at >= 1000) {
      this.remoteRate.set(key, { at: now, count: 1 });
      return true;
    }
    if (window.count >= 20) return false;
    window.count++;
    return true;
  }

  private onCompanionMessage(nick: string, text: string): void {
    const self = this.local?.username ?? this.irc.nick;
    if (!self || nick.toLowerCase() === self.toLowerCase()) return;
    if (!this.settings.show_remote_transforms) return;

    const event: TransformEvent | null = parseCompanionMessage(text, nick);
    if (!event) return;
    if (!this.remoteRateAllowed(nick)) return;

    const key = nick.toLowerCase();
    const user = this.users.get(nick);
    if (!user) {
      // A companion JOIN can arrive just before the main-channel NAMES/state
      // for the same user. Buffer briefly and promote once the user exists.
      if (event.identity) this.pendingRemoteTransforms.delete(key);
      else {
        if (this.pendingRemoteTransforms.size > 100) this.pendingRemoteTransforms.clear();
        this.pendingRemoteTransforms.set(key, { event, at: Date.now() });
      }
      return;
    }
    if (user.muted) return;
    this.acceptRemoteTransform(nick, event);
  }

  private acceptRemoteTransform(nick: string, event: TransformEvent): void {
    const key = nick.toLowerCase();
    if (event.identity) {
      this.remoteTransforms.delete(key);
      if (this.userIsOnStage(nick)) this.scheduleRemoteRender();
      return;
    }
    // Keep the transform even if the main character announcement has not
    // arrived yet. It is only applied once user.character matches.
    this.remoteTransforms.set(key, {
      character: event.character,
      transform: clampTransform(event, REMOTE_TRANSFORM_LIMITS),
    });
    if (this.userIsOnStage(nick)) this.scheduleRemoteRender();
  }

  private promotePendingTransform(nick: string): void {
    const key = nick.toLowerCase();
    const pending = this.pendingRemoteTransforms.get(key);
    if (!pending) return;
    this.pendingRemoteTransforms.delete(key);
    if (Date.now() - pending.at > 10_000) return;
    if (this.users.get(nick)?.muted) return;
    this.acceptRemoteTransform(nick, pending.event);
  }

  private userIsOnStage(nick: string): boolean {
    const user = this.users.get(nick);
    return Boolean(
      user &&
        this.scene &&
        !user.muted &&
        user.location === this.scene.location &&
        user.sublocation === this.scene.sublocation,
    );
  }

  private scheduleRemoteRender(): void {
    if (this.remoteRenderScheduled) return;
    this.remoteRenderScheduled = true;
    const run = () => {
      this.remoteRenderScheduled = false;
      void this.rerenderScene();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else run();
  }

  private pruneRemoteTransform(user: UserState): void {
    const remote = this.remoteTransforms.get(user.username.toLowerCase());
    if (remote && (!user.character || remote.character.toLowerCase() !== user.character.toLowerCase())) {
      this.remoteTransforms.delete(user.username.toLowerCase());
    }
  }

  private transformForUser(user: UserState): SpriteTransform | undefined {
    if (user.username === this.local?.username) {
      if (this.editTransform && this.editTransform.character === user.character) {
        return isIdentityTransform(this.editTransform.transform) ? undefined : this.editTransform.transform;
      }
      const saved = getSpriteTransform(this.settings, user.character);
      return isIdentityTransform(saved) ? undefined : saved;
    }
    if (!this.settings.show_remote_transforms || !user.character) return undefined;
    const remote = this.remoteTransforms.get(user.username.toLowerCase());
    if (!remote || remote.character.toLowerCase() !== user.character.toLowerCase()) return undefined;
    const clamped = clampTransform(remote.transform, REMOTE_TRANSFORM_LIMITS);
    return isIdentityTransform(clamped) ? undefined : clamped;
  }

  // ---------------------------------------------------------------- slots

  private slotKey(k: SlotKey): string {
    return `${k.location}\u0000${k.sublocation}`;
  }

  private listsFor(location: string, sublocation: string): SlotLists {
    const key = this.slotKey({ location, sublocation });
    let lists = this.slots.get(key);
    if (!lists) {
      lists = { left: [], center: [], right: [], overlay: [] };
      this.slots.set(key, lists);
    }
    return lists;
  }

  private removeUserFromSlots(username: string): void {
    for (const lists of this.slots.values()) {
      for (const key of ["left", "center", "right", "overlay"] as const) {
        const idx = lists[key].indexOf(username);
        if (idx >= 0) lists[key].splice(idx, 1);
      }
    }
  }

  private placeUser(user: UserState): void {
    if (!user.location) return;
    this.removeUserFromSlots(user.username);
    const lists = this.listsFor(user.location, user.sublocation);
    if (user.character === "Narrator") {
      lists.overlay.push(user.username);
      return;
    }
    if (user.position === "left") lists.left.push(user.username);
    else if (user.position === "right") lists.right.push(user.username);
    else lists.center.push(user.username);
  }

  private updateSlotsForUser(user: UserState): void {
    if (!user.location) return;
    const inCurrent = this.scene && user.location === this.scene.location && user.sublocation === this.scene.sublocation;
    if (inCurrent && !user.muted) {
      this.placeUser(user);
      void this.rerenderScene();
    } else {
      this.removeUserFromSlots(user.username);
      if (inCurrent) void this.rerenderScene();
    }
  }

  async rerenderScene(): Promise<void> {
    if (!this.scene) return;
    const token = ++this.renderToken;
    const { location, sublocation } = this.scene;
    const lists = this.listsFor(location, sublocation);
    const pick = async (slot: "left" | "center" | "right" | "overlay"): Promise<SceneSlotModel | null> => {
      const arr = lists[slot];
      while (arr.length) {
        const username = arr[arr.length - 1];
        const user = this.users.get(username) ?? (this.local?.username === username ? this.local : undefined);
        if (!user || user.location !== location || user.sublocation !== sublocation) {
          arr.pop();
          continue;
        }
        const ref = await this.assets.resolveSprite(user.character ?? "RedHerring", user.currentSprite, this.settings);
        return {
          ref,
          flip: user.spriteOption === 0,
          username: user.username,
          transform: this.transformForUser(user),
        };
      }
      return null;
    };
    const [left, center, right, overlay] = await Promise.all([
      pick("left"),
      pick("center"),
      pick("right"),
      pick("overlay"),
    ]);
    if (token !== this.renderToken) return;
    let cg: SpriteRef | null = null;
    for (const s of [center, left, right, overlay]) {
      if (s?.ref.cg) {
        cg = s.ref;
        break;
      }
    }
    this.hooks.sceneChanged({
      location,
      sublocation,
      background: this.assets.sublocationFile(location, sublocation),
      foreground: this.assets.foregroundFile(location, sublocation),
      left: cg ? null : left,
      center: cg ? null : center,
      right: cg ? null : right,
      overlay: cg ? null : overlay,
      cg,
    });
  }

  private sublocationFor(location: string, sub: string): string {
    const loc = this.assets.location(location);
    if (loc && loc.subs.includes(sub)) return sub;
    return "Missingno";
  }

  // --------------------------------------------------------------- sending

  private broadcast(payload: string): boolean {
    if (!this.connected) {
      this.hooks.toast("Not connected to IRC.", "error");
      return false;
    }
    if (!payloadFits(payload, this.irc.channel)) {
      this.hooks.toast("That message is too long for IRC.", "error");
      return false;
    }
    this.irc.sendPayload(payload);
    return true;
  }

  private enqueueLocal(payload: string): void {
    this.queue.push({ event: parseMessage(payload, SELF) });
  }

  localMeta(): CharacterMeta | null {
    if (!this.local?.character) return null;
    return this.charMetas.get(this.local.character) ?? null;
  }

  private buildChatPayload(content: string): string | null {
    if (!this.local) return null;
    const colorId = COLOR_NAMES.indexOf(this.local.pendingColor);
    const payload = serializeChatFitted(
      {
        location: this.local.location!,
        sublocation: this.local.chosenSublocation,
        character: this.local.character!,
        sprite: this.local.chosenSprite,
        position: this.local.chosenPosition,
        colorId: colorId >= 0 ? colorId : 0,
        spriteOption: this.local.chosenOption,
        sfx: this.local.pendingSfx,
        content,
      },
      this.irc.channel,
    );
    return payload;
  }

  private buildIconPayload(): string {
    const l = this.local!;
    return serializeIcon({
      location: l.location!,
      sublocation: l.chosenSublocation,
      character: l.character!,
      sprite: l.chosenSprite,
      position: l.chosenPosition,
      spriteOption: l.chosenOption,
      dance: l.dance,
    });
  }

  private chosenToCurrent(): void {
    const l = this.local!;
    l.currentSprite = l.chosenSprite;
    l.sublocation = l.chosenSublocation;
    l.position = l.chosenPosition;
    l.spriteOption = l.chosenOption;
  }

  async sendChat(rawText: string): Promise<void> {
    await this.sendChatText(rawText, true);
  }

  private async sendChatText(rawText: string, interpretCommands: boolean): Promise<void> {
    if (!this.local) return;
    if (!this.local.character) {
      this.hooks.toast("Choose a character first.", "error");
      return;
    }
    let text = rawText.replace(/[\r\n]/g, " ");
    if (text.length > 250) {
      this.hooks.toast("Message too long (max 250 characters).", "error");
      return;
    }
    if (!text.trim()) return;
    if (interpretCommands) {
      if (this.handleCommandIfAny(text)) return;
      for (const [shortcut, replacement] of Object.entries(this.settings.command_shortcuts)) {
        if (text.startsWith(shortcut) && !this.isCommand(text)) {
          text = replacement + text.slice(shortcut.length) + "'";
          this.handleCommandIfAny(text);
          return;
        }
      }
    }
    const payload = this.buildChatPayload(text);
    if (!payload) {
      this.hooks.toast("That message is too long for IRC (UTF-8).", "error");
      return;
    }
    if (!this.broadcast(payload)) return;
    this.chosenToCurrent();
    this.enqueueLocal(payload);
    this.resetPending();
    this.hooks.localChanged();
  }

  sendNullpost(force = false, danceStep = false): void {
    if (!this.local?.character) return;
    const now = performance.now();
    // Dance steps must not be dropped by the anti-spam throttle: every
    // user-sent nullpost while dancing is one flip.
    if (!force && !this.local.dance && now - this.lastNullpost < 250) return;
    this.lastNullpost = now;
    if (danceStep && this.local.dance) {
      // Alternate the actual stage pose, so repeated nullposts keep flipping
      // instead of re-sending the same pose.
      this.local.chosenOption = this.local.spriteOption === 0 ? 1 : 0;
    }
    const payload = this.buildIconPayload();
    if (!this.broadcast(payload)) return;
    this.chosenToCurrent();
    this.enqueueLocal(payload);
    this.hooks.localChanged();
  }

  private resetPending(): void {
    if (!this.local) return;
    this.local.pendingColor = "normal";
    this.local.pendingSfx = null;
    this.hooks.localChanged();
  }

  setColor(name: string): void {
    if (!this.local) return;
    const normalized = name.toLowerCase() as ColorName;
    if (COLOR_NAMES.includes(normalized)) {
      this.local.pendingColor = normalized;
      this.hooks.localChanged();
    }
  }

  setSfx(name: string | null): void {
    if (!this.local) return;
    this.local.pendingSfx = name && name !== "None" ? name : null;
    this.hooks.localChanged();
  }

  selectSprite(name: string): void {
    if (!this.local) return;
    this.local.chosenSprite = name;
    this.hooks.localChanged();
  }

  setPosition(pos: string): void {
    if (!this.local || !POSITION_SET.has(pos)) return;
    this.local.chosenPosition = pos;
    this.hooks.localChanged();
  }

  setFlip(flip: boolean): void {
    if (!this.local) return;
    this.local.chosenOption = flip ? 0 : 1;
    this.hooks.localChanged();
  }

  setSublocation(sub: string): void {
    if (!this.local) return;
    if (!this.assets.location(this.local.location!)?.subs.includes(sub)) return;
    this.local.chosenSublocation = sub;
    this.settingsStore.set("last_sublocation", sub);
    this.hooks.localChanged();
  }

  setDance(on: boolean): void {
    if (!this.local) return;
    this.local.dance = on;
    this.hooks.localChanged();
    // The dance state is a presence flag, not a cosmetic update: announce it
    // immediately even if another nullpost was just sent, or other clients
    // never learn that this user is dancing. The dance step toggles the pose,
    // so checking Dance itself is the first flip.
    this.sendNullpost(true, true);
  }

  async moveTo(location: string, sublocation?: string): Promise<void> {
    if (!this.local || !this.assets.hasLocation(location)) return;
    this.local.location = location;
    const loc = this.assets.location(location);
    const sub =
      sublocation && loc?.subs.includes(sublocation)
        ? sublocation
        : this.assets.firstSublocation(location, this.settings.last_sublocation);
    this.local.chosenSublocation = sub;
    this.local.sublocation = sub;
    this.removeUserFromSlots(this.local.username);
    this.placeUser(this.local);
    this.settingsStore.set("last_location", location);
    this.settingsStore.set("last_sublocation", sub);
    this.hooks.log({ username: "You", text: `moved to ${location}.`, system: true });
    this.broadcast(serializeLocation(location));
    this.hooks.localChanged();
  }

  async selectCharacter(name: string): Promise<void> {
    if (!this.local) return;
    const entry = this.assets.characterEntry(name);
    if (!entry) {
      this.hooks.toast(`Character ${name} is not installed.`, "error");
      return;
    }
    const meta = await this.assets.character(name);
    this.charMetas.set(meta.name, meta);
    this.local.character = meta.name;
    this.local.chosenSprite = this.assets.spriteNames(meta)[0] ?? "4";
    this.local.currentSprite = this.local.chosenSprite;
    this.removeUserFromSlots(this.local.username);
    this.placeUser(this.local);
    this.settingsStore.set("last_character", meta.name);
    this.broadcast(serializeCharacter(meta.name, meta.link, meta.version));
    this.publishCharacterTransform(meta.name);
    this.hooks.localChanged();
    this.hooks.iconsChanged();
    await this.rerenderScene();
  }

  async setCharacterFromLogin(name: string): Promise<void> {
    if (!this.local) {
      await this.chooseLoginCharacter(name);
      return;
    }
    await this.selectCharacter(name);
  }

  // -------------------------------------------------------------- commands

  get commandNames(): string[] {
    return ["roll", "clear", "color", "refresh", "choice", "move", "subloc", "random", "help"];
  }

  private isCommand(text: string): boolean {
    if (!text.startsWith("/")) return false;
    const name = text.slice(1).split(" ")[0];
    return this.commandNames.includes(name);
  }

  private handleCommandIfAny(text: string): boolean {
    if (!this.isCommand(text)) return false;
    const [cmdPart, ...rest] = text.split(" ");
    const name = cmdPart.slice(1);
    const arg = rest.join(" ");
    void this.runCommand(name, arg);
    return true;
  }

  private async runCommand(name: string, arg: string): Promise<void> {
    switch (name) {
      case "roll": {
        const outcome = rollDice(arg);
        if (!outcome.ok) {
          this.hooks.toast(outcome.error, "error");
          return;
        }
        const payload = serializeRoll(outcome.text);
        if (!this.broadcast(payload)) return;
        this.enqueueLocal(payload);
        return;
      }
      case "clear": {
        if (!this.local) return;
        if (this.hooks.isTextboxDisplaying()) return;
        if (!this.hooks.isCurrentSpeaker(this.local.username)) return;
        const payload = serializeClear(this.local.location!);
        if (!this.broadcast(payload)) return;
        this.enqueueLocal(payload);
        return;
      }
      case "color": {
        const m = arg.match(/^([a-z]*)\s*["'](.*)["']$/i);
        if (!m) {
          this.hooks.toast("Usage: /color <name> 'text'", "error");
          return;
        }
        this.setColor(m[1]);
        await this.sendChatText(m[2], false);
        if (this.local) this.local.pendingColor = "normal";
        this.hooks.localChanged();
        return;
      }
      case "refresh": {
        await this.refresh();
        return;
      }
      case "choice": {
        const m = arg.match(/^(@.*\S)? *"(.*)"\s*"(.*)"$/);
        if (!m) {
          this.hooks.toast('Usage: /choice [@user, @user] "question" "opt1;opt2"', "error");
          return;
        }
        const users = m[1]
          ? m[1]
              .replace(/@/g, "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : "everyone";
        const options = splitChoiceOptions(m[3]);
        const payload = serializeChoice(m[2], options, users);
        if (!this.broadcast(payload)) return;
        this.enqueueLocal(payload);
        return;
      }
      case "move": {
        if (!this.assets.hasLocation(arg.trim())) {
          this.hooks.toast(`Unknown location: ${arg.trim()}`, "error");
          return;
        }
        await this.moveTo(arg.trim());
        return;
      }
      case "subloc": {
        if (!this.local) return;
        const query = arg.trim();
        if (!query) {
          this.hooks.toast("Usage: /subloc <name>", "error");
          return;
        }
        const loc = this.assets.location(this.local.location!);
        if (!loc) return;
        const exact = loc.subs.find((s) => s === query);
        const sub = exact ?? loc.subs.find((s) => s.toLowerCase().includes(query.toLowerCase()));
        if (!sub) {
          this.hooks.toast(`No sublocation matches "${query}".`, "error");
          return;
        }
        this.setSublocation(sub);
        return;
      }
      case "random": {
        const what = arg.trim().toLowerCase();
        if (what === "char" || what === "character") {
          const list = this.assets.characterIndex;
          if (!list.length) return;
          await this.selectCharacter(list[Math.floor(Math.random() * list.length)].name);
        } else if (what === "subloc" || what === "sublocation") {
          if (!this.local) return;
          const loc = this.assets.location(this.local.location!);
          if (!loc) return;
          this.setSublocation(loc.subs[Math.floor(Math.random() * loc.subs.length)]);
        } else if (what === "music" || what === "track") {
          const tracks = this.allTracks();
          if (!tracks.length) {
            this.hooks.toast("No music list is loaded.", "error");
            return;
          }
          const track = tracks[Math.floor(Math.random() * tracks.length)];
          this.playTrack(track.name, track.url);
        } else {
          this.hooks.toast("Usage: /random char|subloc|music", "error");
        }
        return;
      }
      case "help": {
        this.hooks.log({ username: "", text: "Available commands:", system: true });
        for (const c of this.commandNames) this.hooks.log({ username: "", text: `/${c}`, system: true });
        return;
      }
    }
  }

  async refresh(): Promise<void> {
    try {
      this.manifest = await this.assets.init();
      this.musicSections = await this.assets.musicList();
      if (this.local?.character) {
        const meta = await this.assets.character(this.local.character);
        this.charMetas.set(meta.name, meta);
      }
      this.hooks.musicListChanged(this.musicSections);
      this.hooks.iconsChanged();
      this.hooks.localChanged();
      await this.rerenderScene();
      this.hooks.log({ username: "", text: "Refreshed locations, characters, sounds and music.", system: true });
    } catch (err) {
      this.hooks.toast(`Refresh failed: ${String(err)}`, "error");
    }
  }

  // -------------------------------------------------------------- OOC / PM

  sendOOC(text: string): void {
    if (!this.local) return;
    let content = text.replace(/[\r\n]/g, " ");
    if (content.length > 400) {
      this.hooks.toast("OOC message too long (max 400).", "error");
      return;
    }
    if (!content.trim()) return;
    if (content.startsWith(";")) {
      const payload = serializeLOOC(this.local.location!, content.slice(1).trim());
      if (!this.broadcast(payload)) return;
      this.enqueueLocal(payload);
    } else {
      const payload = serializeOOC(content);
      if (!this.broadcast(payload)) return;
      this.enqueueLocal(payload);
    }
  }

  sendPM(nick: string, text: string): void {
    if (!this.connected) {
      this.hooks.toast("Not connected.", "error");
      return;
    }
    let content = text.replace(/[\r\n]/g, " ");
    if (content.length > 400) {
      this.hooks.toast("PM too long (max 400).", "error");
      return;
    }
    if (!content.trim()) return;
    const wire = content.length > 480 ? content.slice(0, 480) + ".." : content;
    this.irc.sendPrivate(nick, wire);
    this.addConversationMessage(nick, { from: this.local?.username ?? "You", text: content, ts: Date.now() });
    this.hooks.pmChanged();
  }

  private addConversationMessage(nick: string, msg: PMMessage): void {
    const list = this.conversations.get(nick) ?? [];
    list.push(msg);
    if (list.length > 500) list.splice(0, list.length - 500);
    this.conversations.set(nick, list);
  }

  // ---------------------------------------------------------------- music

  playTrack(trackName: string, url: string): void {
    if (!this.local) return;
    if (url.length > 400) {
      this.hooks.toast("Music URL too long (max 400).", "error");
      return;
    }
    const title = this.settings.hide_music_title ? "Hidden track" : trackName || "URL Track";
    const payload = serializeMusic(title, url);
    if (!this.broadcast(payload)) return;
    this.enqueueLocal(payload);
  }

  stopMusic(): void {
    const payload = serializeMusic("stop", "0");
    if (!this.broadcast(payload)) return;
    this.enqueueLocal(payload);
  }

  resetMusic(): void {
    this.audio.music.stop();
    this.hooks.playing("");
    this.hooks.musicState(false);
  }

  allTracks(): MusicTrack[] {
    const out: MusicTrack[] = [];
    for (const section of this.musicSections) {
      for (const item of section.tracks) if (item.type === "track") out.push(item);
      for (const sub of section.subsections) {
        for (const item of sub.items) if (item.type === "track") out.push(item);
      }
    }
    return out;
  }

  setMusicVolumeFromSlider(): void {
    this.applyVolumes();
  }

  private applyVolumes(): void {
    this.audio.setVolumes({
      blip: this.settingsStore.volume("blip"),
      effect: this.settingsStore.volume("effect"),
      music: this.settingsStore.volume("music"),
    });
    this.audio.music.setLoop(this.settings.loop_music);
  }

  // ------------------------------------------------------------ inventory

  sendItem(name: string): void {
    const item = this.inventory.find((i) => i.name === name);
    if (!item) return;
    const combined = item.name.length + item.description.length + item.imageLink.length + (this.local?.username.length ?? 0);
    if (combined > 420) {
      this.hooks.toast("Item name, description and link are too long (max 420).", "error");
      return;
    }
    const payload = serializeItem(item.name, item.description, item.imageLink, this.local?.username ?? "");
    if (!this.broadcast(payload)) return;
    this.enqueueLocal(payload);
  }

  addInventoryItem(item: InventoryItem): void {
    const idx = this.inventory.findIndex((i) => i.name === item.name);
    if (idx >= 0) this.inventory[idx] = item;
    else this.inventory.push(item);
    this.saveInventory();
  }

  deleteInventoryItem(name: string): void {
    this.inventory = this.inventory.filter((i) => i.name !== name);
    this.saveInventory();
  }

  private loadInventory(): InventoryItem[] {
    try {
      const raw = localStorage.getItem("mysteryonline-web-inventory-v1");
      if (!raw) return [];
      const parsed = JSON.parse(raw) as InventoryItem[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveInventory(): void {
    try {
      localStorage.setItem("mysteryonline-web-inventory-v1", JSON.stringify(this.inventory));
    } catch {
      // ignore
    }
  }

  // --------------------------------------------------------------- choice

  answerChoice(option: string, whisper: boolean): void {
    const prompt = this.activeChoice;
    if (!prompt) return;
    this.activeChoice = null;
    if (this.local) this.local.hasChoicePopup = false;
    this.sendChoiceAnswer(prompt.sender, whisper, option);
    if (!whisper) void this.sendChatText(option, false);
  }

  refuseChoice(): void {
    const prompt = this.activeChoice;
    if (!prompt) return;
    this.activeChoice = null;
    if (this.local) this.local.hasChoicePopup = false;
    this.sendChoiceAnswer(prompt.sender, "Refused", "");
  }

  private sendChoiceAnswer(questioner: string, whisper: boolean | "Busy" | "Refused", option: string): void {
    const payload = serializeChoiceAnswer(questioner, whisper, option);
    if (!this.broadcast(payload)) return;
    this.enqueueLocal(payload);
  }

  // ------------------------------------------------------------------ DLC

  private maybeAddDLC(name: string, link: string, version: string, exists: boolean): void {
    if (!link || link === "no link" || !/^https?:\/\//i.test(link)) return;
    const localEntry = this.assets.characterEntry(name);
    let needed = !exists;
    if (exists && localEntry) {
      const remote = Number.parseFloat(version);
      const localVer = Number.parseFloat(localEntry.version);
      if (Number.isFinite(remote) && Number.isFinite(localVer) && remote > localVer) needed = true;
    }
    if (!needed) return;
    const key = `${name}#${link}#${version}`;
    this.dlc.set(key, { name, link, version });
    this.hooks.dlcChanged();
  }

  // ---------------------------------------------------------------- utils

  setMuted(nick: string, muted: boolean): void {
    const user = this.users.get(nick);
    if (!user) return;
    user.muted = muted;
    if (muted) {
      this.remoteTransforms.delete(nick.toLowerCase());
      this.removeUserFromSlots(nick);
    } else this.updateSlotsForUser(user);
    this.hooks.usersChanged();
    void this.rerenderScene();
  }

  async warpTo(nick: string): Promise<void> {
    const user = this.users.get(nick);
    if (!user?.location || !this.assets.hasLocation(user.location)) return;
    const sub = user.sublocation && user.sublocation !== "Missingno" ? user.sublocation : undefined;
    if (this.local?.location === user.location) {
      if (sub) this.setSublocation(sub);
      return;
    }
    await this.moveTo(user.location, sub);
  }

  private checkMention(content: string, sender: string): void {
    const name = this.local?.username;
    if (!name) return;
    const mention = `@${name}`;
    if (content === mention || content.includes(mention + " ")) this.hooks.notifyMention(sender);
  }

  private notifyOOC(): void {
    const delay = Math.max(1, this.settings.ooc_notif_delay) * 1000;
    if (Date.now() - this.lastOOCNotification < delay) return;
    this.lastOOCNotification = Date.now();
    this.hooks.notifyOOC();
  }

  getLocalDisplayName(): string {
    return this.localMeta()?.display ?? this.local?.username ?? "";
  }

  isSelfSpeaker(): boolean {
    return true;
  }

  updateSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.settingsStore.set(key, value);
  }

  beginEditTransform(character: string, transform: SpriteTransform): void {
    this.editTransform = { character, transform: clampTransform(transform) };
  }

  setLiveTransform(character: string, transform: SpriteTransform): void {
    this.editTransform = { character, transform: clampTransform(transform) };
  }

  clearEditTransform(): void {
    this.editTransform = null;
  }

  saveSpriteTransform(character: string, transform: SpriteTransform): void {
    const clamped = clampTransform(transform);
    const next = { ...this.settings.sprite_transforms };
    if (isIdentityTransform(clamped)) delete next[character];
    else next[character] = clamped;
    this.editTransform = null;
    this.updateSetting("sprite_transforms", next);
    this.publishTransform(clamped, character, false, isIdentityTransform(clamped));
    void this.rerenderScene();
  }

  resetSpriteTransform(character: string, stayEditing = false): void {
    const next = { ...this.settings.sprite_transforms };
    delete next[character];
    this.updateSetting("sprite_transforms", next);
    if (stayEditing) {
      this.editTransform = { character, transform: identityTransform() };
      this.publishTransform(identityTransform(), character, true, true);
    } else {
      this.editTransform = null;
      this.publishTransform(identityTransform(), character, false, true);
    }
    void this.rerenderScene();
  }

  setShareTransform(on: boolean): void {
    if (!on) {
      this.clearTransformQueue();
      const character = this.local?.character;
      if (character) this.publishTransform(identityTransform(), character, false, true, true);
    }
    this.updateSetting("share_transform", on);
    if (on) this.publishCurrentTransform();
  }

  setShowRemoteTransforms(on: boolean): void {
    this.updateSetting("show_remote_transforms", on);
    if (!on) {
      this.remoteTransforms.clear();
      void this.rerenderScene();
    }
  }

  clearTextbox(): void {
    this.hooks.clearTextbox();
  }

  disconnect(message = "Disconnected."): void {
    this.irc.disconnect();
    this.connected = false;
    this.connecting = false;
    this.users.clear();
    this.slots.clear();
    this.queue = [];
    this.conversations.clear();
    this.activeChoice = null;
    this.local = null;
    this.scene = null;
    this.editTransform = null;
    this.remoteTransforms.clear();
    this.pendingRemoteTransforms.clear();
    this.companionUsers.clear();
    this.clearTransformQueue();
    this.lastNullpost = 0;
    this.hooks.usersChanged();
    this.hooks.loggedOut(message);
  }
}

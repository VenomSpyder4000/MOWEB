import type {
  App,
  ChoicePrompt,
  DisplayTextOptions,
  InventoryItem,
  LogEntry,
  OOCEntry,
  SceneModel,
  SceneSlotModel,
  UIHooks,
  UserState,
} from "./app";
import { COLOR_NAMES, RAINBOW_COLORS, RAINBOW_PASTEL, POSITIONS } from "./protocol/types";
import type { CharacterMeta, MusicSection, MusicTrack, SpriteRef } from "./core/assets";
import { isPlayableMusicUrl } from "./core/audio";
import { spriteTransformCss } from "./core/transform";
import { EditModeController, type EditSlot } from "./editmode";

type LeftTab = "preview" | "other" | "music";
type RightTab = "ooc" | "online" | "volume" | "music";
type LogTab = "log" | "truths";

/** Protocol color IDs archived in the Truths log: red, blue, golden, purple. */
const TRUTH_COLOR_IDS = new Set([1, 2, 3, 6]);

/** How many recent IC messages the NVL panel keeps on screen. */
const NVL_MAX_MESSAGES = 8;

interface ModalHandle {
  close: () => void;
  body: HTMLElement;
  root: HTMLElement;
}

const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
};

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function clearNode(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function safeHttpUrl(raw: string): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, window.location.href);
    if (url.protocol === "http:" && window.location.protocol === "https:") url.protocol = "https:";
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export class UI implements UIHooks {
  private app: App;
  private logEntries: LogEntry[] = [];
  private oocEntries: OOCEntry[] = [];
  private leftTab: LeftTab = "preview";
  private rightTab: RightTab = "ooc";
  private logTab: LogTab = "log";
  private iconsPage = 0;
  private iconsCharacter = "";
  private iconNames: string[] = [];
  private iconMeta: CharacterMeta | null = null;
  private selectedSprite = "";
  private currentScene: SceneModel | null = null;
  private typingTimer: number | null = null;
  private typingSpan: HTMLSpanElement | null = null;
  private typingQueue: string[] = [];
  private typingSpeed = 60;
  private prevSpeaker = "";
  private nvlHistoryStart = 0;
  private pmModal: {
    root: HTMLElement;
    body: HTMLElement;
    nick: string | null;
    close: () => void;
  } | null = null;
  private unreadPM = new Set<string>();
  private pmFlag = false;
  private titleFlashTimer: number | null = null;
  private originalTitle = document.title;
  private toastTimer: number | null = null;
  private modalCount = 0;
  private modalSeq = 0;
  private tooltipTimer: number | null = null;
  private musicTreeQuery = "";
  private loginChar = "RedHerring";
  private editMode!: EditModeController;

  constructor(app: App) {
    this.app = app;
  }

  mount(): void {
    this.buildShell();
    this.editMode = new EditModeController(this.app, {
      stage: $("stage"),
      localSlot: () => this.localSlot(),
      closeSettings: () => this.closeTopModal(),
      toast: (message, kind) => this.toast(message, kind),
    });
    this.bindStatic();
    this.renderLoginChar();
    this.setupStageScaling();
    this.refreshToolbar();
    this.renderLeftPanel();
    this.renderRightPanel();
    this.renderIcons();
  }

  // --------------------------------------------------------------- shell

  private buildShell(): void {
    const root = $("app");
    root.innerHTML = `
      <section class="screen login-screen" id="login-screen">
        <img class="login-bg" id="login-bg" alt="">
        <div class="login-shade"></div>
        <div class="login-card">
          <img class="login-title" id="login-title" alt="Mystery Online">
          <form id="login-form" autocomplete="off">
            <label class="field">Username
              <input id="login-username" maxlength="16" spellcheck="false" placeholder="YourUsernameHere">
            </label>
            <button type="submit" class="primary" id="login-btn">Log in</button>
          </form>
          <div class="login-char" id="login-char"></div>
          <div class="login-actions">
            <button id="btn-choose-char">Choose character</button>
            <button id="btn-choose-server">Choose server</button>
            <button id="btn-login-settings">Settings</button>
            <button id="btn-help">Help</button>
            <button id="btn-rules">Rules</button>
          </div>
          <div class="login-status" id="login-status" role="status" aria-live="polite" hidden></div>
          <div class="version">Mystery Online Web · speaks the v1.3.4 wire protocol</div>
        </div>
      </section>

      <section class="screen main-screen" id="main-screen" hidden>
        <header class="topbar">
          <button class="icon-btn" id="menu-btn" title="Menu">☰</button>
          <div class="playing" id="playing">Playing: </div>
          <div class="conn" id="conn">Connecting…</div>
        </header>
        <div class="layout">
          <aside class="col left-col">
            <nav class="tabs" id="left-tabs">
              <button data-tab="preview" class="active">Preview</button>
              <button data-tab="other">Other</button>
              <button data-tab="music">Music list</button>
            </nav>
            <div class="panel left-panel" id="left-panel"></div>
            <div class="icon-grid-wrap">
              <div class="icon-grid-head">
                <button id="icons-prev" class="icon-btn" title="Previous page">◀</button>
                <span id="icons-page">1</span>
                <button id="icons-next" class="icon-btn" title="Next page">▶</button>
              </div>
              <div class="icon-grid" id="icon-grid"></div>
            </div>
          </aside>

          <main class="col center-col">
            <div class="stage-wrap" id="stage-wrap">
              <div class="stage" id="stage">
                <img class="stage-bg" id="stage-bg" alt="">
                <div class="slot slot-left" id="slot-left"><div class="sprite"></div></div>
                <div class="slot slot-center" id="slot-center"><div class="sprite"></div></div>
                <div class="slot slot-right" id="slot-right"><div class="sprite"></div></div>
                <img class="stage-fg" id="stage-fg" alt="">
                <div class="slot slot-overlay" id="slot-overlay"><div class="sprite"></div></div>
                <div class="stage-cg" id="stage-cg"></div>
                <div class="edit-overlay" id="edit-overlay" hidden>
                  <div class="edit-toolbar" id="edit-toolbar" role="toolbar" aria-label="Character edit controls">
                    <button id="edit-apply" class="primary" aria-label="Apply character adjustment">Apply</button>
                    <button id="edit-cancel" aria-label="Cancel character adjustment">Cancel</button>
                    <button id="edit-reset" aria-label="Reset character adjustment">Reset</button>
                    <span class="edit-readout" id="edit-readout" aria-live="polite"></span>
                  </div>
                  <div class="edit-box" id="edit-box">
                    <span class="edit-handle nw" data-handle="nw"></span>
                    <span class="edit-handle ne" data-handle="ne"></span>
                    <span class="edit-handle sw" data-handle="sw"></span>
                    <span class="edit-handle se" data-handle="se"></span>
                    <span class="edit-rotate" data-handle="rotate" title="Rotate"></span>
                  </div>
                </div>
                <div class="textbox" id="textbox">
                  <div class="textbox-bg" id="textbox-bg"></div>
                  <div class="name-tag" id="name-tag"></div>
                  <div class="text-content" id="text-content"></div>
                </div>
              </div>
            </div>
            <div class="input-row">
              <input id="msg-input" placeholder="Say something…  (empty Enter changes your sprite)" autocomplete="off" maxlength="250">
              <button id="send-btn" class="primary">Send</button>
            </div>
            <div class="toolbar">
              <label>Color <select id="toolbar-color"></select></label>
              <label>Item <select id="toolbar-item"></select></label>
              <label>SFX <select id="toolbar-sfx"></select></label>
              <span class="spacer"></span>
              <button id="menu-btn-2" class="menu-btn">Menu</button>
            </div>
          </main>

          <aside class="col right-col">
            <div class="log-panel">
              <nav class="tabs log-tabs" id="log-tabs" role="tablist" aria-label="Chat log">
                <button type="button" role="tab" data-log-tab="log" aria-controls="main-log" aria-selected="true" class="active">Log</button>
                <button type="button" role="tab" data-log-tab="truths" aria-controls="truths-log" aria-selected="false">Truths</button>
              </nav>
              <div class="log" id="main-log" role="log" aria-live="polite" aria-relevant="additions" aria-label="Chat log"></div>
              <div class="log" id="truths-log" role="log" aria-live="polite" aria-relevant="additions" aria-label="Truths chat log" hidden></div>
            </div>
            <nav class="tabs" id="right-tabs">
              <button data-tab="ooc" class="active">OOC</button>
              <button data-tab="online">Online</button>
              <button data-tab="volume">Volume</button>
              <button data-tab="music">Music</button>
            </nav>
            <div class="panel right-panel" id="right-panel"></div>
          </aside>
        </div>
        <div class="status-banner" id="status-banner" hidden></div>
      </section>

      <div id="modal-root"></div>
      <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
      <div id="tooltip-preview" class="tooltip-preview" hidden></div>
    `;
  }

  onReady(): void {
    const misc = this.app.assets.manifest?.misc ?? {};
    const bg = $("login-bg") as HTMLImageElement;
    const title = $("login-title") as HTMLImageElement;
    if (misc.loginBg) bg.src = this.app.assets.misc("loginBg") ?? "";
    if (misc.title) title.src = this.app.assets.misc("title") ?? "";
    title.addEventListener("error", () => {
      title.style.display = "none";
    });
    const boxChar = this.app.assets.misc("boxChar");
    const textbox = this.app.assets.misc("textbox");
    if (boxChar) document.documentElement.style.setProperty("--boxchar", `url("${boxChar}")`);
    if (textbox) document.documentElement.style.setProperty("--textbox-img", `url("${textbox}")`);
    const username = $("login-username") as HTMLInputElement;
    // Asset loading can finish after the user starts typing; never clobber it.
    if (!username.value.trim()) {
      username.value =
        this.app.settings.last_username === "YourUsernameHere" ? "" : this.app.settings.last_username;
    }
    this.loginChar = this.app.settings.last_character || "RedHerring";
    this.renderLoginChar();
    this.refreshToolbar();
    this.renderIcons();
    this.applyTextboxStyle();
    this.applyTextboxMode();
    this.setLeftTab(this.leftTab);
    this.setRightTab(this.rightTab);
    this.setLogTab(this.logTab);
    this.renderLeftPanel();
    this.renderRightPanel();
  }

  fatal(message: string): void {
    const status = $("login-status");
    status.hidden = false;
    status.className = "login-status error";
    status.textContent = message;
    $("login-btn").setAttribute("disabled", "true");
  }

  // -------------------------------------------------------------- static

  private bindStatic(): void {
    $("login-form").addEventListener("submit", (e) => {
      e.preventDefault();
      void this.doLogin();
    });
    $("btn-choose-char").addEventListener("click", () => void this.openCharacterSelect(true));
    $("btn-choose-server").addEventListener("click", () => this.openServerForm());
    $("btn-login-settings").addEventListener("click", () => this.openSettings());
    $("btn-help").addEventListener("click", () => void this.openTextFile("help.txt", "Help"));
    $("btn-rules").addEventListener("click", () => void this.openTextFile("rules.txt", "Rules"));
    ($("login-username") as HTMLInputElement).addEventListener("input", () => {
      const value = ($("login-username") as HTMLInputElement).value;
      const err = this.app.validateUsername(value);
      const status = $("login-status");
      if (value && err) {
        status.hidden = false;
        status.className = "login-status error";
        status.textContent = err;
      } else if (status.textContent && !this.app.connected) {
        status.hidden = true;
      }
    });

    $("left-tabs").addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest("button[data-tab]") as HTMLButtonElement | null;
      if (btn) this.setLeftTab(btn.dataset.tab as LeftTab);
    });
    $("right-tabs").addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest("button[data-tab]") as HTMLButtonElement | null;
      if (btn) this.setRightTab(btn.dataset.tab as RightTab);
    });
    $("log-tabs").addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest("button[data-log-tab]") as HTMLButtonElement | null;
      if (btn) this.setLogTab(btn.dataset.logTab as LogTab);
    });

    $("send-btn").addEventListener("click", () => this.sendInput());
    const input = $("msg-input") as HTMLInputElement;
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.sendInput();
      }
    });

    $("icons-prev").addEventListener("click", () => {
      if (this.iconsPage > 0) {
        this.iconsPage--;
        this.renderIcons();
      }
    });
    $("icons-next").addEventListener("click", () => {
      const max = Math.max(0, Math.ceil(this.iconNames.length / 54) - 1);
      if (this.iconsPage < max) {
        this.iconsPage++;
        this.renderIcons();
      }
    });

    $("toolbar-color").addEventListener("change", (e) => {
      this.app.setColor((e.target as HTMLSelectElement).value);
    });
    $("toolbar-item").addEventListener("change", (e) => {
      const select = e.target as HTMLSelectElement;
      if (select.value && select.value !== "no item") this.app.sendItem(select.value);
      select.value = "no item";
      $("msg-input").focus();
    });
    $("toolbar-sfx").addEventListener("change", (e) => {
      this.app.setSfx((e.target as HTMLSelectElement).value);
      $("msg-input").focus();
    });

    $("menu-btn").addEventListener("click", (e) => this.openContextMenu(e.clientX, e.clientY));
    $("menu-btn-2").addEventListener("click", (e) => this.openContextMenu(e.clientX, e.clientY));
    $("main-screen").addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.openContextMenu(e.clientX, e.clientY);
    });

    window.addEventListener("resize", () => this.setupStageScaling());
    document.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        const top = this.topModal();
        if (top) {
          this.trapFocus(e, top);
          return;
        }
      }
      if (e.key === "Escape") {
        this.closeTopModal();
        return;
      }
      if (isTypingTarget(e.target) && e.target !== $("msg-input")) return;
      const key = this.keyString(e);
      const kb = this.app.settings.keybindings;
      if (key === kb.open_character_select) {
        e.preventDefault();
        void this.openCharacterSelect(!this.app.local);
      } else if (key === kb.open_inventory) {
        e.preventDefault();
        this.openInventory();
      } else if (key === kb.refresh) {
        e.preventDefault();
        void this.app.refresh();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.restoreTitle();
    });
    window.addEventListener("focus", () => this.restoreTitle());
  }

  private keyString(e: KeyboardEvent): string {
    const parts: string[] = [];
    if (e.ctrlKey) parts.push("ctrl");
    if (e.altKey) parts.push("alt");
    if (e.shiftKey) parts.push("shift");
    if (e.metaKey) parts.push("meta");
    parts.push(e.key.toLowerCase());
    return parts.join("+");
  }

  private audioUnlock(): void {
    this.app.audio.unlock();
    if ("Notification" in window && Notification.permission === "default") {
      void Notification.requestPermission();
    }
  }

  private async doLogin(): Promise<void> {
    const username = ($("login-username") as HTMLInputElement).value.trim();
    this.audioUnlock();
    await this.app.login(username);
  }

  private renderLoginChar(): void {
    const host = $("login-char");
    clearNode(host);
    if (!this.app.assets.manifest) return;
    const entry = this.app.assets.characterEntry(this.loginChar) ?? this.app.assets.characterEntry("RedHerring");
    if (!entry) return;
    const avatar = make("img", "login-avatar");
    avatar.src = this.app.assets.avatarUrl(entry.name);
    avatar.alt = "";
    const label = make("div", "login-char-name", `Character: ${entry.display}`);
    host.append(avatar, label);
  }

  // --------------------------------------------------------------- hooks

  log(entry: LogEntry): void {
    this.logEntries.push(entry);
    if (this.logEntries.length > 1000) this.logEntries.splice(0, this.logEntries.length - 1000);
    this.appendLogLine($("main-log"), entry);
    if (entry.colorId !== undefined && TRUTH_COLOR_IDS.has(entry.colorId)) {
      this.appendLogLine($("truths-log"), entry);
    }
  }

  private appendLogLine(log: HTMLElement, entry: LogEntry): void {
    log.appendChild(this.buildLogLine(entry));
    while (log.childElementCount > 500) log.removeChild(log.firstElementChild!);
    if (this.app.settings.log_scrolling) log.scrollTop = log.scrollHeight;
  }

  ooc(entry: OOCEntry): void {
    this.oocEntries.push(entry);
    if (this.oocEntries.length > 1000) this.oocEntries.splice(0, this.oocEntries.length - 1000);
    if (this.rightTab === "ooc") {
      const log = document.getElementById("ooc-log");
      if (log) {
        log.appendChild(this.buildOOCLine(entry));
        if (this.app.settings.ooc_scrolling) log.scrollTop = log.scrollHeight;
      }
    } else if (!entry.own) {
      const tab = $("right-tabs").querySelector('button[data-tab="ooc"]');
      tab?.classList.add("notify");
    }
  }

  usersChanged(): void {
    if (this.rightTab === "online") this.renderRightPanel();
  }

  localChanged(): void {
    this.updateToolbarSelection();
    if (this.leftTab === "preview") this.renderPreview();
    this.updateIconSelection();
    this.updateNameTagPreview();
  }

  sceneChanged(model: SceneModel): void {
    this.currentScene = model;
    this.renderScene(model);
    this.editMode?.sceneChanged(model);
  }

  displayText(opts: DisplayTextOptions): void {
    if (this.app.settings.nvl_mode) {
      this.displayNvlText(opts);
      return;
    }

    const content = $("text-content");
    const tag = $("name-tag");
    const name = opts.rpgMode ? opts.displayName : opts.username;
    const box = $("textbox");
    box.classList.toggle("rpg", opts.rpgMode);
    tag.textContent = name;

    const currentLen = (content.textContent ?? "").length;
    if (this.prevSpeaker !== opts.username || currentLen + opts.content.length > 240) {
      this.clearTextbox();
    }
    this.prevSpeaker = opts.username;
    this.setTransparency(opts.transparency);

    if (opts.colorId !== 0 || opts.instantText || this.prefersReducedMotion()) {
      this.stopTyping();
      content.replaceChildren();
      if (opts.colorId === 0) {
        const span = make("span", "", opts.content);
        content.appendChild(span);
      } else if (opts.colorId === 5) {
        this.appendRainbow(content, opts.content, opts.suppressRainbow);
        this.app.audio.playGeneral("rainbow");
      } else {
        const color = COLOR_NAMES[opts.colorId] ?? "normal";
        const hex = color === "normal" ? "ffffff" : colorHex(color);
        const span = make("span", "", opts.content);
        span.style.color = `#${hex}`;
        content.appendChild(span);
        // The desktop asset is "gold.mp3"; the protocol color name is "golden".
        this.app.audio.playGeneral(color === "golden" ? "gold" : color);
      }
      content.appendChild(document.createTextNode(" "));
      return;
    }

    // Typewriter, appending to the existing paragraph.
    const span = make("span", "typed");
    content.appendChild(span);
    this.typingSpan = span;
    this.typingQueue = [...opts.content];
    this.typingSpeed = Math.max(1, Math.min(60, opts.speed));
    const interval = 1000 / this.typingSpeed;
    this.typingTimer = window.setInterval(() => {
      const ch = this.typingQueue.shift();
      if (ch === undefined) {
        this.stopTyping();
        content.appendChild(document.createTextNode(" "));
        return;
      }
      span.textContent += ch;
      this.app.audio.playBlip();
    }, interval);
  }

  private displayNvlText(opts: DisplayTextOptions): void {
    const content = $("text-content");
    const box = $("textbox");
    const name = opts.rpgMode ? opts.displayName : opts.username;
    box.classList.toggle("rpg", opts.rpgMode);
    $("name-tag").textContent = name;
    this.setTransparency(opts.transparency);

    this.stopTyping();
    const previousSpeaker = content.lastElementChild?.getAttribute("data-speaker") ?? "";
    const line = make("div", "nvl-line");
    line.dataset.speaker = name;
    if (name && name !== previousSpeaker) line.appendChild(make("span", "nvl-speaker", `${name}:`));
    const text = make("span", "nvl-text");
    line.appendChild(text);
    content.appendChild(line);
    this.trimNvlLines();
    this.scrollTextboxToBottom();

    if (opts.colorId === 0 && !opts.instantText && !this.prefersReducedMotion()) {
      this.typeNvlText(text, opts.content, opts.speed);
      return;
    }

    this.applyColoredText(text, opts.content, opts.colorId, opts.suppressRainbow);
    this.playColorSound(opts.colorId);
    this.scrollTextboxToBottom();
  }

  private typeNvlText(span: HTMLSpanElement, text: string, speed: number): void {
    this.stopTyping();
    this.typingSpan = span;
    this.typingQueue = [...text];
    this.typingSpeed = Math.max(1, Math.min(60, speed));
    const interval = 1000 / this.typingSpeed;
    this.typingTimer = window.setInterval(() => {
      const ch = this.typingQueue.shift();
      if (ch === undefined) {
        this.stopTyping();
        return;
      }
      span.textContent += ch;
      this.app.audio.playBlip();
      this.scrollTextboxToBottom();
    }, interval);
  }

  private trimNvlLines(): void {
    const lines = [...$("text-content").querySelectorAll<HTMLElement>(".nvl-line")];
    for (let i = 0; i < lines.length - NVL_MAX_MESSAGES; i++) lines[i].remove();
    this.ensureFirstNvlSpeaker();
  }

  private ensureFirstNvlSpeaker(): void {
    const first = $("text-content").querySelector<HTMLElement>(".nvl-line");
    if (!first || first.querySelector(".nvl-speaker")) return;
    const speaker = first.dataset.speaker;
    if (!speaker) return;
    first.prepend(make("span", "nvl-speaker", `${speaker}:`));
  }

  private scrollTextboxToBottom(): void {
    const content = $("text-content");
    content.scrollTop = content.scrollHeight;
  }

  private applyColoredText(
    parent: HTMLElement,
    text: string,
    colorId: number,
    suppressRainbow: boolean,
  ): void {
    if (colorId === 5) {
      this.appendRainbow(parent, text, suppressRainbow);
      return;
    }
    if (colorId > 0) {
      const color = COLOR_NAMES[colorId] ?? "normal";
      const hex = color === "normal" ? "ffffff" : colorHex(color);
      const span = make("span", "", text);
      span.style.color = `#${hex}`;
      parent.appendChild(span);
      return;
    }
    parent.appendChild(make("span", "", text));
  }

  private playColorSound(colorId: number): void {
    if (colorId === 5) {
      this.app.audio.playGeneral("rainbow");
      return;
    }
    if (colorId > 0) {
      const color = COLOR_NAMES[colorId] ?? "normal";
      this.app.audio.playGeneral(color === "golden" ? "gold" : color);
    }
  }

  private logDisplayName(username: string): string {
    if (!this.app.settings.rpg_mode) return username;
    const user =
      this.app.local?.username === username ? this.app.local : this.app.users.get(username);
    const meta = user?.character ? this.app.assets.characterEntry(user.character) : null;
    return meta?.display || username;
  }

  private renderNvlHistory(): void {
    const content = $("text-content");
    this.stopTyping();
    content.replaceChildren();
    const entries = this.logEntries
      .slice(this.nvlHistoryStart)
      .filter((entry) => !entry.system && !!entry.username)
      .slice(-NVL_MAX_MESSAGES);
    let previousSpeaker = "";
    for (const entry of entries) {
      const line = make("div", "nvl-line");
      const name = this.logDisplayName(entry.username);
      line.dataset.speaker = name;
      if (name && name !== previousSpeaker) line.appendChild(make("span", "nvl-speaker", `${name}:`));
      previousSpeaker = name;
      const text = make("span", "nvl-text");
      this.applyColoredText(text, entry.text, entry.colorId ?? 0, this.app.settings.suppress_rainbow);
      line.appendChild(text);
      content.appendChild(line);
    }
    const last = entries[entries.length - 1];
    $("name-tag").textContent = last ? this.logDisplayName(last.username) : "";
    this.prevSpeaker = last?.username ?? "";
    this.scrollTextboxToBottom();
  }

  private renderLastNormal(): void {
    const content = $("text-content");
    this.stopTyping();
    content.replaceChildren();
    const entry = [...this.logEntries].reverse().find((e) => !e.system && !!e.username);
    if (!entry) {
      $("name-tag").textContent = "";
      this.prevSpeaker = "";
      return;
    }
    const box = $("textbox");
    box.classList.toggle("rpg", this.app.settings.rpg_mode);
    $("name-tag").textContent = this.logDisplayName(entry.username);
    const text = make("span");
    this.applyColoredText(text, entry.text, entry.colorId ?? 0, this.app.settings.suppress_rainbow);
    content.appendChild(text);
    content.appendChild(document.createTextNode(" "));
    this.prevSpeaker = entry.username;
  }

  isTextboxDisplaying(): boolean {
    return this.typingTimer !== null;
  }

  private prefersReducedMotion(): boolean {
    return (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  isCurrentSpeaker(username: string): boolean {
    return this.prevSpeaker === username;
  }

  clearTextbox(): void {
    this.stopTyping();
    $("text-content").replaceChildren();
    this.prevSpeaker = "";
    if (this.app.settings.nvl_mode) this.nvlHistoryStart = this.logEntries.length;
  }

  playing(label: string): void {
    $("playing").textContent = label ? `Playing: ${label}` : "Playing: ";
  }

  status(state: "connecting" | "connected" | "reconnecting" | "disconnected", detail?: string): void {
    const conn = $("conn");
    const banner = $("status-banner");
    const loginStatus = $("login-status");
    const labels: Record<string, string> = {
      connecting: "Connecting…",
      connected: "Connected",
      reconnecting: "Reconnecting…",
      disconnected: "Disconnected",
    };
    conn.textContent = labels[state] ?? state;
    conn.className = `conn ${state}`;
    if (state === "connected") {
      banner.hidden = true;
      loginStatus.hidden = true;
    } else if (state === "reconnecting" || state === "disconnected") {
      banner.hidden = false;
      banner.textContent = detail ?? labels[state];
    } else if (!$("main-screen").hidden) {
      banner.hidden = false;
      banner.textContent = detail ?? labels[state];
    } else {
      loginStatus.hidden = false;
      loginStatus.className = "login-status";
      loginStatus.textContent = detail ?? labels[state];
    }
  }

  notifyMention(sender: string): void {
    this.flashTitle(`💬 ${sender} mentioned you`);
    this.app.audio.playGeneral("notification");
    this.notifyOS(`Mystery Online`, `${sender} mentioned you!`);
  }

  notifyPM(nick: string): void {
    if (this.pmModal || this.pmFlag) return;
    this.pmFlag = true;
    this.app.audio.playGeneral("codeccall");
    this.flashTitle(`✉ PM from ${nick}`);
    this.notifyOS("Mystery Online", `Private message from ${nick}`);
  }

  notifyOOC(): void {
    this.app.audio.playGeneral("notification");
    const tab = $("right-tabs").querySelector('button[data-tab="ooc"]');
    tab?.classList.add("notify");
  }

  pmChanged(): void {
    if (this.pmModal) {
      this.renderPM();
    }
    if (this.rightTab === "online") this.renderRightPanel();
    this.updateUnreadPM();
  }

  itemReceived(item: InventoryItem): void {
    this.refreshToolbar();
    this.openItemPopup(item);
  }

  choice(prompt: ChoicePrompt): void {
    this.openChoice(prompt);
  }

  toast(message: string, kind: "info" | "error" = "info"): void {
    const toast = $("toast");
    toast.textContent = message;
    toast.className = `toast ${kind}`;
    toast.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 4000);
  }

  dlcChanged(): void {
    // Refreshed lazily when the DLC modal opens.
  }

  iconsChanged(): void {
    this.iconsPage = 0;
    void this.renderIcons();
  }

  musicListChanged(_sections: MusicSection[]): void {
    if (this.leftTab === "music") this.renderLeftPanel();
  }

  musicState(_playing: boolean): void {
    if (this.rightTab === "music") this.renderRightPanel();
  }

  connected(): void {
    $("login-screen").hidden = true;
    $("main-screen").hidden = false;
    this.setupStageScaling();
    this.renderLeftPanel();
    this.renderRightPanel();
    void this.renderIcons();
    this.updateNameTagPreview();
    ($("msg-input") as HTMLInputElement).focus();
  }

  disconnected(): void {
    this.editMode?.stop(true);
    this.toast("Disconnected from IRC. Reconnecting…", "error");
  }

  loggedOut(message = "Disconnected."): void {
    this.editMode?.stop(true);
    this.restoreTitle();
    this.pmFlag = false;
    this.unreadPM.clear();
    for (const backdrop of document.querySelectorAll<HTMLElement>("#modal-root .modal-backdrop")) {
      (backdrop as HTMLElement & { __close?: () => void }).__close?.();
    }
    this.clearTextbox();
    $("name-tag").textContent = "";
    this.logEntries = [];
    this.nvlHistoryStart = 0;
    $("main-log").replaceChildren();
    $("truths-log").replaceChildren();
    this.logTab = "log";
    this.setLogTab("log");
    this.oocEntries = [];
    const oocLog = document.getElementById("ooc-log");
    if (oocLog) oocLog.replaceChildren();
    $("main-screen").hidden = true;
    $("login-screen").hidden = false;
    $("status-banner").hidden = true;
    const conn = $("conn");
    conn.textContent = "Disconnected";
    conn.className = "conn disconnected";
    const status = $("login-status");
    status.hidden = false;
    status.className = "login-status";
    status.textContent = message;
    const username = $("login-username") as HTMLInputElement;
    username.value =
      this.app.settings.last_username === "YourUsernameHere" ? "" : this.app.settings.last_username;
    this.loginChar = this.app.settings.last_character || "RedHerring";
    this.renderLoginChar();
    requestAnimationFrame(() => ($("login-username") as HTMLInputElement).focus());
  }

  // ------------------------------------------------------------- scene

  private localSlot(): EditSlot | null {
    const username = this.app.local?.username;
    const scene = this.currentScene;
    if (!username || !scene || scene.cg) return null;
    for (const which of ["left", "center", "right", "overlay"] as const) {
      const data = scene[which];
      if (data?.username !== username) continue;
      const slot = $(`slot-${which}`);
      const sprite = slot.querySelector<HTMLElement>(".sprite");
      if (sprite) return { slot, sprite, flip: data.flip };
    }
    return null;
  }

  private renderScene(model: SceneModel): void {
    ($("stage-bg") as HTMLImageElement).src = model.background;
    const fg = $("stage-fg") as HTMLImageElement;
    if (model.foreground) {
      fg.src = model.foreground;
      fg.hidden = false;
    } else {
      fg.hidden = true;
      fg.removeAttribute("src");
    }
    this.applySlot($("slot-left"), model.left, "left");
    this.applySlot($("slot-center"), model.center, "center");
    this.applySlot($("slot-right"), model.right, "right");
    this.applySlot($("slot-overlay"), model.overlay, "overlay");
    const cg = $("stage-cg");
    if (model.cg) {
      cg.hidden = false;
      this.applySpriteSheet(cg, model.cg, true);
      for (const id of ["slot-left", "slot-center", "slot-right", "slot-overlay"]) $(id).hidden = true;
      fg.hidden = true;
    } else {
      cg.hidden = true;
      // applySlot already shows only the slots that have a user; do not un-hide empty ones.
      if (model.foreground) fg.hidden = false;
    }
  }

  private applySlot(slot: HTMLElement, data: SceneSlotModel | null, which: string): void {
    const sprite = slot.querySelector<HTMLElement>(".sprite")!;
    if (!data) {
      slot.hidden = true;
      sprite.style.backgroundImage = "";
      return;
    }
    slot.hidden = false;
    slot.dataset.slot = which;
    this.applySpriteSheet(sprite, data.ref, false);
    sprite.style.transform = spriteTransformCss(data.transform, data.flip);
  }

  private applySpriteSheet(el: HTMLElement, ref: SpriteRef, stretch: boolean): void {
    el.style.backgroundImage = `url("${ref.sheetUrl}")`;
    el.style.backgroundRepeat = "no-repeat";
    if (stretch) {
      el.style.width = "800px";
      el.style.height = "600px";
      const sx = 800 / ref.w;
      const sy = 600 / ref.h;
      el.style.backgroundSize = `${ref.sheetW * sx}px ${ref.sheetH * sy}px`;
      el.style.backgroundPosition = `${-ref.x * sx}px ${-ref.y * sy}px`;
    } else {
      el.style.width = `${ref.w}px`;
      el.style.height = `${ref.h}px`;
      el.style.backgroundSize = `${ref.sheetW}px ${ref.sheetH}px`;
      el.style.backgroundPosition = `${-ref.x}px ${-ref.y}px`;
    }
  }

  private setupStageScaling(): void {
    const wrap = document.getElementById("stage-wrap");
    const stage = document.getElementById("stage");
    if (!wrap || !stage) return;
    const width = wrap.clientWidth || 800;
    const availHeight = Math.max(240, window.innerHeight - 210);
    const scale = Math.max(0.25, Math.min(1.5, Math.min(width / 800, availHeight / 600)));
    stage.style.transform = `translateX(-50%) scale(${scale})`;
    wrap.style.height = `${Math.round(600 * scale)}px`;
    this.editMode?.stageScaled();
  }

  private applyTextboxStyle(): void {
    const bg = $("textbox-bg");
    const img = this.app.assets.misc("textbox");
    if (img) bg.style.backgroundImage = `url("${img}")`;
    this.setTransparency(this.app.settings.textbox_transparency);
  }

  private applyTextboxMode(): void {
    const box = $("textbox");
    const bg = $("textbox-bg");
    const nvl = this.app.settings.nvl_mode;
    box.classList.toggle("nvl", nvl);
    if (nvl) {
      // The regular textbox art is stretched badly by the large NVL panel, so
      // use a quiet translucent gradient like a visual-novel text layer.
      bg.style.backgroundImage =
        "linear-gradient(180deg, rgba(8, 8, 14, 0.62), rgba(3, 3, 8, 0.9))";
      this.renderNvlHistory();
    } else {
      const img = this.app.assets.manifest ? this.app.assets.misc("textbox") : null;
      bg.style.backgroundImage = img ? `url("${img}")` : "";
      this.renderLastNormal();
    }
  }

  private setTransparency(value: number): void {
    const bg = $("textbox-bg");
    bg.style.opacity = String(Math.max(0, Math.min(1, value / 100)));
    document.documentElement.style.setProperty("--textbox-alpha", String(value / 100));
  }

  private updateNameTagPreview(): void {
    // The name tag is set when a message is displayed; nothing to do until then.
  }

  private appendRainbow(parent: HTMLElement, text: string, pastel: boolean): void {
    const spectrum = pastel ? RAINBOW_PASTEL : RAINBOW_COLORS;
    let i = 0;
    for (const ch of text) {
      const span = make("span", "", ch);
      span.style.color = `#${spectrum[i % spectrum.length]}`;
      if (ch !== " ") i++;
      parent.appendChild(span);
    }
  }

  private stopTyping(): void {
    if (this.typingTimer !== null) window.clearInterval(this.typingTimer);
    this.typingTimer = null;
    this.typingSpan = null;
    this.typingQueue = [];
  }

  // -------------------------------------------------------------- log

  private buildLogLine(entry: LogEntry): HTMLElement {
    const line = make("div", "log-line");
    if (entry.system) line.classList.add("system");
    if (entry.own) line.classList.add("own");
    if (entry.username) {
      const user = make("span", "log-user", `${entry.username}: `);
      line.appendChild(user);
    }
    const textHost = make("span", "log-text");
    if (entry.colorId === 5) this.appendRainbow(textHost, entry.text, this.app.settings.suppress_rainbow);
    else if (entry.colorId && entry.colorId > 0) {
      const name = COLOR_NAMES[entry.colorId] ?? "normal";
      const span = make("span", "", entry.text);
      span.style.color = `#${colorHex(name)}`;
      textHost.appendChild(span);
    } else {
      this.appendLinkedText(textHost, entry.text);
    }
    line.appendChild(textHost);
    line.addEventListener("click", () => {
      const url = firstHttpUrl(entry.text);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      else void copyText(entry.username ? `${entry.username}: ${entry.text}` : entry.text);
    });
    return line;
  }

  private buildOOCLine(entry: OOCEntry): HTMLElement {
    const line = make("div", "ooc-line");
    if (entry.system) line.classList.add("system");
    if (entry.looc) line.classList.add("looc");
    if (entry.own) line.classList.add("own");
    const user = make("span", "ooc-user", `${entry.sender}: `);
    const text = make("span", "ooc-text");
    this.appendLinkedText(text, entry.text);
    line.append(user, text);
    line.addEventListener("click", () => {
      const url = firstHttpUrl(entry.text);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      else void copyText(`${entry.sender}: ${entry.text}`);
    });
    return line;
  }

  private appendLinkedText(parent: HTMLElement, text: string): void {
    const re = /(https?:\/\/[^\s<>"']+)/gi;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      const href = safeHttpUrl(m[0]);
      if (href) {
        const a = make("a", "link", m[0]);
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.addEventListener("click", (e) => e.stopPropagation());
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(m[0]));
      }
      last = m.index + m[0].length;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  // ------------------------------------------------------------- tabs

  private setLeftTab(tab: LeftTab): void {
    this.leftTab = tab;
    for (const b of $("left-tabs").querySelectorAll("button")) {
      b.classList.toggle("active", (b as HTMLElement).dataset.tab === tab);
    }
    this.renderLeftPanel();
  }

  private setRightTab(tab: RightTab): void {
    this.rightTab = tab;
    for (const b of $("right-tabs").querySelectorAll("button")) {
      b.classList.toggle("active", (b as HTMLElement).dataset.tab === tab);
    }
    const oocTab = $("right-tabs").querySelector('button[data-tab="ooc"]');
    if (tab === "ooc") oocTab?.classList.remove("notify");
    this.renderRightPanel();
  }

  private setLogTab(tab: LogTab): void {
    this.logTab = tab;
    for (const b of $("log-tabs").querySelectorAll<HTMLButtonElement>("button[data-log-tab]")) {
      const active = b.dataset.logTab === tab;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    }
    const mainLog = $("main-log");
    const truthsLog = $("truths-log");
    mainLog.hidden = tab !== "log";
    truthsLog.hidden = tab !== "truths";
    const log = tab === "truths" ? truthsLog : mainLog;
    if (this.app.settings.log_scrolling) log.scrollTop = log.scrollHeight;
  }

  private renderLeftPanel(): void {
    const panel = $("left-panel");
    clearNode(panel);
    if (this.leftTab === "preview") this.renderPreview();
    else if (this.leftTab === "other") this.renderOtherTab();
    else this.renderMusicList();
  }

  private renderPreview(): void {
    const panel = $("left-panel");
    clearNode(panel);
    const local = this.app.local;
    if (!local) return;
    const loc = this.app.assets.location(local.location ?? "Hakuryou");
    if (!loc) return;
    const stage = make("div", "preview-stage");
    const bg = make("img", "preview-bg");
    bg.src = this.app.assets.sublocationFile(local.location!, local.chosenSublocation);
    bg.alt = "";
    const sprite = make("div", "preview-sprite");
    stage.append(bg, sprite);
    panel.appendChild(stage);

    const controls = make("div", "preview-controls");
    const flipLabel = make("label", "check");
    const flip = make("input") as HTMLInputElement;
    flip.type = "checkbox";
    flip.checked = local.chosenOption === 0;
    flip.addEventListener("change", () => this.app.setFlip(flip.checked));
    flipLabel.append(flip, document.createTextNode(" Flip"));

    const posLabel = make("label", "inline");
    const posSelect = make("select");
    for (const pos of POSITIONS) {
      const opt = make("option", "", pos) as HTMLOptionElement;
      opt.value = pos;
      posSelect.appendChild(opt);
    }
    posSelect.value = local.chosenPosition;
    posSelect.addEventListener("change", () => this.app.setPosition(posSelect.value));
    posLabel.append(document.createTextNode("Position "), posSelect);

    const subLabel = make("label", "inline");
    const subSelect = make("select", "subloc-select");
    const favs = new Set(this.app.settings.fav_subloc);
    const ordered = [
      ...loc.subs.filter((s) => favs.has(`${local.location}_${s}`)),
      ...loc.subs.filter((s) => !favs.has(`${local.location}_${s}`)),
    ];
    for (const sub of ordered) {
      const opt = make("option", "", sub) as HTMLOptionElement;
      opt.value = sub;
      if (favs.has(`${local.location}_${sub}`)) opt.classList.add("fav");
      subSelect.appendChild(opt);
    }
    subSelect.value = local.chosenSublocation;
    subSelect.addEventListener("change", () => this.app.setSublocation(subSelect.value));
    subLabel.append(document.createTextNode("Sublocation "), subSelect);

    controls.append(flipLabel, posLabel, subLabel);
    panel.appendChild(controls);

    const token = ++this.previewToken;
    void this.app.assets
      .resolveSprite(local.character ?? "RedHerring", local.chosenSprite, this.app.settings)
      .then((ref) => {
        if (token !== this.previewToken) return;
        this.applySpriteScaled(sprite, ref, 1 / 3);
        const position = local.chosenPosition;
        sprite.style.left = position === "left" ? "25%" : position === "right" ? "75%" : "50%";
        sprite.style.transform = local.chosenOption === 0 ? "translateX(-50%) scaleX(-1)" : "translateX(-50%)";
      })
      .catch(() => {});
  }

  private previewToken = 0;

  private applySpriteScaled(el: HTMLElement, ref: SpriteRef, scale: number): void {
    el.style.backgroundImage = `url("${ref.sheetUrl}")`;
    el.style.backgroundRepeat = "no-repeat";
    el.style.width = `${ref.w * scale}px`;
    el.style.height = `${ref.h * scale}px`;
    el.style.backgroundSize = `${ref.sheetW * scale}px ${ref.sheetH * scale}px`;
    el.style.backgroundPosition = `${-ref.x * scale}px ${-ref.y * scale}px`;
  }

  private renderOtherTab(): void {
    const panel = $("left-panel");
    clearNode(panel);
    const s = this.app.settings;

    const trans = this.sliderRow("Textbox transparency", 0, 100, s.textbox_transparency, (v) => {
      this.app.updateSetting("textbox_transparency", v);
      this.setTransparency(v);
    });
    const speed = this.sliderRow("Textbox speed", 1, 60, s.textbox_speed, (v) => {
      this.app.updateSetting("textbox_speed", v);
    });
    const danceLabel = make("label", "check");
    const dance = make("input") as HTMLInputElement;
    dance.type = "checkbox";
    dance.checked = this.app.local?.dance ?? false;
    dance.addEventListener("change", () => this.app.setDance(dance.checked));
    danceLabel.append(dance, document.createTextNode(" Dance (broadcasts a nullpost)"));

    const tip = make(
      "p",
      "hint",
      "Dance makes every dancing user in the same sublocation flip together when one of them sends a nullpost.",
    );

    const refresh = make("button", "primary", "Refresh assets");
    const refreshHint = make(
      "p",
      "hint",
      "Reload characters, locations, sounds and music from public/assets. Same as /refresh (Alt+R).",
    );
    refresh.addEventListener("click", async () => {
      refresh.disabled = true;
      refresh.textContent = "Refreshing…";
      try {
        await this.app.refresh();
      } finally {
        refresh.disabled = false;
        refresh.textContent = "Refresh assets";
      }
    });
    const refreshBox = make("div", "asset-refresh");
    refreshBox.append(refresh, refreshHint);

    panel.append(trans, speed, danceLabel, tip, refreshBox);
  }

  private sliderRow(
    label: string,
    min: number,
    max: number,
    value: number,
    onInput: (v: number) => void,
  ): HTMLElement {
    const row = make("div", "slider-row");
    const head = make("div", "slider-head");
    const name = make("span", "", label);
    const out = make("span", "slider-value", String(value));
    head.append(name, out);
    const input = make("input") as HTMLInputElement;
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    input.addEventListener("input", () => {
      const v = Number(input.value);
      out.textContent = String(v);
      onInput(v);
    });
    row.append(head, input);
    return row;
  }

  private renderMusicList(): void {
    const panel = $("left-panel");
    clearNode(panel);
    const searchRow = make("div", "search-row");
    const search = make("input") as HTMLInputElement;
    search.placeholder = "Search tracks…  ([section, <subsection)";
    search.value = this.musicTreeQuery;
    const clearBtn = make("button", "", "Clear");
    const tree = make("div", "music-tree");
    const draw = () => {
      this.musicTreeQuery = search.value;
      clearNode(tree);
      this.drawMusicTree(tree, this.musicTreeQuery);
    };
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        draw();
      }
    });
    clearBtn.addEventListener("click", () => {
      search.value = "";
      draw();
    });
    searchRow.append(search, clearBtn);
    panel.append(searchRow, tree);
    this.drawMusicTree(tree, this.musicTreeQuery);
  }

  private drawMusicTree(host: HTMLElement, query: string): void {
    const q = query.trim();
    const sections = this.app.musicSections;
    if (!sections.length) {
      host.appendChild(make("p", "hint", "No music list is installed. Put musiclist.txt in public/assets/ and use /refresh."));
      return;
    }
    if (q.startsWith("[")) {
      const needle = q.slice(1).toLowerCase();
      for (const section of sections.filter((s) => s.name.toLowerCase().startsWith(needle))) {
        host.appendChild(this.musicSectionNode(section, true));
      }
      return;
    }
    if (q.startsWith("<")) {
      const needle = q.slice(1).toLowerCase();
      for (const section of sections) {
        const subs = section.subsections.filter((s) => s.name.toLowerCase().startsWith(needle));
        if (subs.length) host.appendChild(this.musicSectionNode({ ...section, subsections: subs }, true));
      }
      return;
    }
    if (q) {
      const needle = q.toLowerCase();
      const flat = make("div", "music-section");
      const tracks = this.app.allTracks().filter((t) => t.name.toLowerCase().startsWith(needle));
      for (const track of tracks) flat.appendChild(this.musicTrackNode(track));
      if (!tracks.length) flat.appendChild(make("p", "hint", "No matching tracks."));
      host.appendChild(flat);
      return;
    }
    for (const section of sections) host.appendChild(this.musicSectionNode(section, false));
  }

  private musicSectionNode(section: MusicSection, forceOpen: boolean): HTMLElement {
    const box = make("div", "music-section");
    const head = make("button", "music-section-head", `[${section.name}]`);
    let open = forceOpen || this.musicOpen.has(section.name);
    if (!this.musicOpen.has(section.name) && !forceOpen) open = false;
    head.addEventListener("click", () => {
      if (this.musicOpen.has(section.name)) this.musicOpen.delete(section.name);
      else this.musicOpen.add(section.name);
      this.renderMusicList();
    });
    box.appendChild(head);
    if (!open) return box;
    const body = make("div", "music-section-body");
    for (const item of section.tracks) {
      if (item.type === "track") body.appendChild(this.musicTrackNode(item));
      else body.appendChild(make("div", "music-label", `\\${item.text}`));
    }
    for (const sub of section.subsections) {
      body.appendChild(make("div", "music-subsection", `<${sub.name}>`));
      for (const item of sub.items) {
        if (item.type === "track") body.appendChild(this.musicTrackNode(item));
        else body.appendChild(make("div", "music-label", `\\${item.text}`));
      }
    }
    box.appendChild(body);
    return box;
  }

  private musicOpen = new Set<string>();

  private musicTrackNode(track: MusicTrack): HTMLElement {
    const row = make("div", "music-track");
    const name = make("span", "music-track-name", track.name);
    const play = make("button", "icon-btn play-btn", "▶");
    play.title = "Play";
    play.setAttribute("aria-label", `Play ${track.name}`);
    play.addEventListener("click", (e) => {
      e.stopPropagation();
      this.app.playTrack(track.name, track.url);
    });
    row.append(name, play);
    row.addEventListener("dblclick", () => this.app.playTrack(track.name, track.url));
    row.title = track.url;
    return row;
  }

  // ------------------------------------------------------------- icons

  private async renderIcons(): Promise<void> {
    const grid = $("icon-grid");
    const local = this.app.local;
    if (!local?.character) {
      clearNode(grid);
      return;
    }
    if (this.iconsCharacter !== local.character) {
      this.iconsCharacter = local.character;
      this.iconsPage = 0;
      try {
        this.iconMeta = await this.app.assets.character(local.character);
        this.iconNames = this.app.assets.iconNames(this.iconMeta);
      } catch {
        this.iconNames = [];
      }
    }
    if (!this.iconMeta) return;
    clearNode(grid);
    const maxPage = Math.max(0, Math.ceil(this.iconNames.length / 54) - 1);
    this.iconsPage = Math.min(this.iconsPage, maxPage);
    const pageNames = this.iconNames.slice(this.iconsPage * 54, this.iconsPage * 54 + 54);
    const meta = this.iconMeta;
    const token = ++this.iconToken;
    for (const name of pageNames) {
      const btn = make("button", "icon-cell");
      btn.dataset.sprite = name;
      btn.title = name;
      btn.addEventListener("click", () => this.app.selectSprite(name));
      btn.addEventListener("mouseenter", (e) => this.showIconTooltip(e.currentTarget as HTMLElement, meta, name));
      btn.addEventListener("mouseleave", () => this.hideIconTooltip());
      grid.appendChild(btn);
      void this.app.assets.resolveIcon(meta, name, this.app.settings).then((ref) => {
        if (token !== this.iconToken) return;
        btn.style.backgroundImage = `url("${ref.sheetUrl}")`;
        btn.style.backgroundSize = `${ref.sheetW}px ${ref.sheetH}px`;
        btn.style.backgroundPosition = `${-ref.x}px ${-ref.y}px`;
      });
    }
    $("icons-page").textContent = `${this.iconsPage + 1} / ${maxPage + 1}`;
    this.updateIconSelection();
  }

  private iconToken = 0;

  private updateIconSelection(): void {
    const selected = this.app.local?.chosenSprite ?? "";
    this.selectedSprite = selected;
    for (const cell of $("icon-grid").querySelectorAll<HTMLElement>(".icon-cell")) {
      cell.classList.toggle("selected", cell.dataset.sprite === selected);
    }
  }

  private showIconTooltip(anchor: HTMLElement, meta: CharacterMeta, name: string): void {
    if (!this.app.settings.sprite_tooltips) return;
    if (this.tooltipTimer !== null) window.clearTimeout(this.tooltipTimer);
    const delay = this.tooltipVisible ? 200 : 400;
    this.tooltipTimer = window.setTimeout(() => {
      void this.app.assets.resolveSprite(meta.name, name, this.app.settings).then((ref) => {
        const tip = $("tooltip-preview");
        tip.hidden = false;
        tip.style.backgroundImage = `url("${ref.sheetUrl}")`;
        tip.style.backgroundSize = `${ref.sheetW * 0.8}px ${ref.sheetH * 0.8}px`;
        tip.style.backgroundPosition = `${-ref.x * 0.8}px ${-ref.y * 0.8}px`;
        tip.style.width = `${ref.w * 0.8}px`;
        tip.style.height = `${ref.h * 0.8}px`;
        const rect = anchor.getBoundingClientRect();
        const maxX = window.innerWidth - ref.w * 0.8 - 12;
        tip.style.left = `${Math.max(8, Math.min(maxX, rect.right + 8))}px`;
        tip.style.top = `${Math.max(8, Math.min(window.innerHeight - ref.h * 0.8 - 12, rect.top - 20))}px`;
        this.tooltipVisible = true;
      });
    }, delay);
  }

  private tooltipVisible = false;

  private hideIconTooltip(): void {
    if (this.tooltipTimer !== null) window.clearTimeout(this.tooltipTimer);
    this.tooltipTimer = null;
    this.tooltipVisible = false;
    $("tooltip-preview").hidden = true;
  }

  // ------------------------------------------------------------- toolbar

  private refreshToolbar(): void {
    if (!this.app.assets.manifest) return;
    const color = $("toolbar-color") as HTMLSelectElement;
    if (!color.options.length) {
      for (const name of COLOR_NAMES) {
        const opt = make("option", "", name) as HTMLOptionElement;
        opt.value = name;
        color.appendChild(opt);
      }
    }
    const item = $("toolbar-item") as HTMLSelectElement;
    clearNode(item);
    const none = make("option", "", "no item") as HTMLOptionElement;
    none.value = "no item";
    item.appendChild(none);
    for (const inv of this.app.inventory) {
      const opt = make("option", "", inv.name) as HTMLOptionElement;
      opt.value = inv.name;
      item.appendChild(opt);
    }
    const sfx = $("toolbar-sfx") as HTMLSelectElement;
    const current = sfx.value;
    clearNode(sfx);
    const noneSfx = make("option", "", "None") as HTMLOptionElement;
    noneSfx.value = "None";
    sfx.appendChild(noneSfx);
    const favs = new Set(this.app.settings.fav_sfx);
    const all = this.app.assets.sfxList();
    const ordered = [...all.filter((s) => favs.has(s)), ...all.filter((s) => !favs.has(s))];
    for (const file of ordered) {
      const opt = make("option", "", file) as HTMLOptionElement;
      opt.value = file;
      if (favs.has(file)) opt.classList.add("fav");
      sfx.appendChild(opt);
    }
    if (current) sfx.value = current;
    this.updateToolbarSelection();
  }

  private updateToolbarSelection(): void {
    const color = $("toolbar-color") as HTMLSelectElement;
    const local = this.app.local;
    if (local) color.value = local.pendingColor;
    const sfx = $("toolbar-sfx") as HTMLSelectElement;
    if (local) sfx.value = local.pendingSfx ?? "None";
  }

  // ------------------------------------------------------------- input

  private sendInput(): void {
    const input = $("msg-input") as HTMLInputElement;
    const text = input.value;
    input.value = "";
    if (text === "") {
      // The user-triggered nullpost is a dance step when Dance is enabled.
      this.app.sendNullpost(false, true);
    } else if (text.trim() !== "") {
      void this.app.sendChat(text);
    }
    input.focus();
  }

  // ------------------------------------------------------------- right

  private renderRightPanel(): void {
    const panel = $("right-panel");
    clearNode(panel);
    if (this.rightTab === "ooc") this.renderOOCTab(panel);
    else if (this.rightTab === "online") this.renderOnlineTab(panel);
    else if (this.rightTab === "volume") this.renderVolumeTab(panel);
    else this.renderMusicTab(panel);
  }

  private renderOOCTab(panel: HTMLElement): void {
    const log = make("div", "ooc-log");
    log.id = "ooc-log";
    log.setAttribute("role", "log");
    log.setAttribute("aria-live", "polite");
    log.setAttribute("aria-relevant", "additions");
    log.setAttribute("aria-label", "OOC log");
    for (const entry of this.oocEntries) log.appendChild(this.buildOOCLine(entry));
    const inputRow = make("div", "ooc-input-row");
    const input = make("input") as HTMLInputElement;
    input.placeholder = "OOC…  (start with ; for local)";
    input.maxLength = 400;
    const send = make("button", "", "Send");
    const doSend = () => {
      const text = input.value;
      input.value = "";
      this.app.sendOOC(text);
      input.focus();
    };
    send.addEventListener("click", doSend);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        doSend();
      }
    });
    inputRow.append(input, send);
    panel.append(log, inputRow);
    if (this.app.settings.ooc_scrolling) log.scrollTop = log.scrollHeight;
  }

  private renderOnlineTab(panel: HTMLElement): void {
    const list = make("div", "online-list");
    const users = [...this.app.users.values()].sort((a, b) => a.username.localeCompare(b.username));
    if (!users.length) list.appendChild(make("p", "hint", "Nobody else is here yet."));
    for (const user of users) {
      const row = make("div", "online-row");
      row.dataset.username = user.username;
      const label = make("button", "online-name");
      label.type = "button";
      const entry = user.character ? this.app.assets.characterEntry(user.character) : null;
      const charName = entry?.display ?? user.character ?? "RedHerring";
      const sub = user.sublocation && user.sublocation !== "Missingno" ? ` · ${user.sublocation}` : "";
      const avatar = make("img", "online-avatar") as HTMLImageElement;
      avatar.src = this.app.assets.avatarUrl(user.character ?? "RedHerring");
      avatar.alt = "";
      avatar.loading = "lazy";
      avatar.decoding = "async";
      const character = make("span", "online-character");
      character.append(avatar, make("span", "online-character-text", `${charName}${sub}`));
      label.append(make("span", "online-user", user.username), character);
      label.title = `${user.username}: ${charName} · ${user.location}${sub}`;
      label.addEventListener("click", () => this.openUserPopup(user));
      const join = make("button", "small-btn join-btn", "Join");
      join.title = `Join ${user.username} in ${user.location}${sub}`;
      join.disabled = !user.location || !this.app.assets.hasLocation(user.location);
      join.addEventListener("click", () => void this.app.warpTo(user.username));
      const pm = make("button", "small-btn pm-btn", "PM");
      if (this.unreadPM.has(user.username)) pm.classList.add("unread");
      pm.addEventListener("click", () => this.openPM(user.username));
      const mute = make("button", "small-btn", user.muted ? "Unmute" : "Mute");
      if (user.muted) mute.classList.add("active");
      mute.addEventListener("click", () => this.app.setMuted(user.username, !user.muted));
      row.append(label, join, pm, mute);
      list.appendChild(row);
    }
    panel.appendChild(list);
  }

  private renderVolumeTab(panel: HTMLElement): void {
    const s = this.app.settings;
    panel.append(
      this.sliderRow("Blips", 0, 100, s.blip_volume, (v) => this.app.updateSetting("blip_volume", v)),
      this.sliderRow("Music", 0, 100, s.music_volume, (v) => this.app.updateSetting("music_volume", v)),
      this.sliderRow("Sound effects", 0, 100, s.effect_volume, (v) => this.app.updateSetting("effect_volume", v)),
    );
  }

  private renderMusicTab(panel: HTMLElement): void {
    const s = this.app.settings;
    const url = make("input") as HTMLInputElement;
    url.placeholder = "https://…  (mp3, wav, ogg, flac, YouTube)";
    const row = make("div", "music-controls");
    const play = make("button", "primary", "Play");
    play.addEventListener("click", () => {
      if (!url.value.trim()) return;
      if (!isPlayableMusicUrl(url.value)) {
        this.toast("That URL is not a playable audio link.", "error");
        return;
      }
      this.app.playTrack("URL Track", url.value.trim());
    });
    const stop = make("button", "", "Stop");
    stop.addEventListener("click", () => this.app.stopMusic());
    const reset = make("button", "", "Reset music");
    reset.addEventListener("click", () => this.app.resetMusic());
    row.append(play, stop, reset);

    const loop = this.checkbox("Loop", s.loop_music, (v) => this.app.updateSetting("loop_music", v));
    const hide = this.checkbox("Hide title", s.hide_music_title, (v) => this.app.updateSetting("hide_music_title", v));
    const dl = this.checkbox("DL Music (play incoming)", s.download_music, (v) =>
      this.app.updateSetting("download_music", v),
    );
    panel.append(url, row, loop, hide, dl);
    panel.appendChild(this.sliderRow("Music volume", 0, 100, s.music_volume, (v) => this.app.updateSetting("music_volume", v)));
    panel.appendChild(make("p", "hint", "Double-click a track in the Music list to play it. The track name is broadcast with the URL."));
  }

  private checkbox(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
    const wrap = make("label", "check");
    const input = make("input") as HTMLInputElement;
    input.type = "checkbox";
    input.checked = value;
    input.addEventListener("change", () => onChange(input.checked));
    wrap.append(input, document.createTextNode(` ${label}`));
    return wrap;
  }

  // -------------------------------------------------------------- modals

  private openModal(
    title: string,
    body: HTMLElement,
    opts: { wide?: boolean; onClose?: () => void; subtitle?: string } = {},
  ): ModalHandle {
    const root = $("modal-root");
    const backdrop = make("div", "modal-backdrop");
    const modal = make("div", `modal${opts.wide ? " wide" : ""}`);
    const titleId = `modal-title-${++this.modalSeq}`;
    const head = make("div", "modal-head");
    const titles = make("div", "modal-titles");
    const heading = make("h2", "", title);
    heading.id = titleId;
    titles.appendChild(heading);
    if (opts.subtitle) titles.appendChild(make("div", "modal-subtitle", opts.subtitle));
    const closeBtn = make("button", "modal-close", "×");
    closeBtn.title = "Close";
    head.append(titles, closeBtn);
    const content = make("div", "modal-body");
    content.appendChild(body);
    modal.append(head, content);
    modal.tabIndex = -1;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", titleId);
    backdrop.appendChild(modal);
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.appendChild(backdrop);
    this.modalCount++;
    this.focusInModal(modal);

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      this.modalCount = Math.max(0, this.modalCount - 1);
      backdrop.remove();
      opts.onClose?.();
      if (previousFocus && previousFocus !== document.body && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
    closeBtn.addEventListener("click", close);
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) close();
    });
    (backdrop as HTMLElement & { __close?: () => void }).__close = close;
    return { close, body: content, root: backdrop };
  }

  private topModal(): HTMLElement | null {
    const modals = $("modal-root").querySelectorAll<HTMLElement>(".modal");
    return modals.length ? modals[modals.length - 1] : null;
  }

  private focusable(modal: HTMLElement): HTMLElement[] {
    const selector =
      'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(modal.querySelectorAll<HTMLElement>(selector)).filter(
      (element) => element.getClientRects().length > 0,
    );
  }

  private focusInModal(modal: HTMLElement): void {
    const autofocus = modal.querySelector<HTMLElement>("[autofocus]");
    const field = modal.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])',
    );
    const target = [autofocus, field, ...this.focusable(modal)].find(
      (element): element is HTMLElement => !!element && element.getClientRects().length > 0,
    );
    (target ?? modal).focus();
  }

  private trapFocus(event: KeyboardEvent, modal: HTMLElement): void {
    const items = this.focusable(modal);
    if (!items.length) {
      event.preventDefault();
      modal.focus();
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    if (!active || !modal.contains(active)) {
      event.preventDefault();
      items[0].focus();
      return;
    }
    if (event.shiftKey && active === items[0]) {
      event.preventDefault();
      items[items.length - 1].focus();
    } else if (!event.shiftKey && active === items[items.length - 1]) {
      event.preventDefault();
      items[0].focus();
    }
  }

  private closeTopModal(): void {
    const root = $("modal-root");
    const all = root.querySelectorAll<HTMLElement>(".modal-backdrop");
    const last = all[all.length - 1] as (HTMLElement & { __close?: () => void }) | undefined;
    last?.__close?.();
  }

  // -------------------------------------------------------- login modals

  private async openCharacterSelect(login: boolean): Promise<void> {
    const index = this.app.assets.characterIndex;
    if (!index.length) {
      this.toast("No characters are installed.", "error");
      return;
    }
    const body = make("div", "character-select");
    const searchRow = make("div", "search-row");
    const search = make("input") as HTMLInputElement;
    search.placeholder = "Search characters or series…";
    const selectedLabel = make("div", "selected-char");
    const current = login ? this.loginChar : this.app.local?.character ?? "RedHerring";
    selectedLabel.textContent = `Selected: ${this.app.assets.characterEntry(current)?.display ?? current}`;
    searchRow.appendChild(search);
    body.append(searchRow, selectedLabel);

    const gridHost = make("div", "char-sections");
    body.appendChild(gridHost);
    const favs = new Set(this.app.settings.fav_characters);
    let query = "";

    const draw = () => {
      clearNode(gridHost);
      const q = query.trim().toLowerCase();
      const matches = q
        ? index.filter(
            (c) =>
              c.name.toLowerCase().startsWith(q) ||
              c.series.toLowerCase().includes(q) ||
              c.extraSeries.some((series) => series.toLowerCase().includes(q)),
          )
        : index;
      const favMatches = matches.filter((c) => favs.has(c.name));
      if (!q && favMatches.length) {
        gridHost.appendChild(this.charSection("Favorites", favMatches, current, login, favs, draw, selectedLabel));
      }
      if (q) {
        gridHost.appendChild(this.charSection("Search results", matches, current, login, favs, draw, selectedLabel));
        return;
      }
      for (const series of this.app.assets.seriesList()) {
        const list = matches.filter((c) => c.series === series || c.extraSeries.includes(series));
        if (list.length) gridHost.appendChild(this.charSection(series, list, current, login, favs, draw, selectedLabel));
      }
    };
    search.addEventListener("input", () => {
      query = search.value;
      draw();
    });
    draw();

    const handle = this.openModal("Choose character", body, {
      wide: true,
      subtitle: "Right-click (or long-press) an avatar to toggle a favorite.",
    });
    const refresh = () => {
      const active = login ? this.loginChar : this.app.local?.character ?? "RedHerring";
      selectedLabel.textContent = `Selected: ${this.app.assets.characterEntry(active)?.display ?? active}`;
      draw();
    };
    body.addEventListener("mo-selected", refresh);
    // Keep a reference so selection can close the modal.
    (body as HTMLElement & { __close?: () => void }).__close = handle.close;
    this.charSelectClose = handle.close;
  }

  private charSelectClose: (() => void) | null = null;

  private charSection(
    title: string,
    entries: { name: string; display: string; avatar: string | null }[],
    current: string,
    login: boolean,
    favs: Set<string>,
    redraw: () => void,
    selectedLabel: HTMLElement,
  ): HTMLElement {
    const section = make("section", "char-section");
    section.appendChild(make("h3", "", title));
    const grid = make("div", "char-grid");
    for (const entry of entries) {
      const btn = make("button", "char-cell");
      if (entry.name === current) btn.classList.add("selected");
      if (favs.has(entry.name)) btn.classList.add("fav");
      const img = make("img") as HTMLImageElement;
      img.src = this.app.assets.avatarUrl(entry.name);
      img.alt = entry.display;
      img.loading = "lazy";
      const name = make("span", "char-name", entry.display);
      btn.append(img, name);
      btn.title = entry.name;
      let suppressClick = false;
      btn.addEventListener("click", (e) => {
        if (suppressClick) {
          suppressClick = false;
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        current = entry.name;
        selectedLabel.textContent = `Selected: ${entry.display}`;
        if (login) {
          void this.app.chooseLoginCharacter(entry.name).then(() => {
            this.loginChar = entry.name;
            this.renderLoginChar();
          });
        } else {
          void this.app.selectCharacter(entry.name);
        }
        redraw();
        this.charSelectClose?.();
        this.charSelectClose = null;
      });
      const toggleFav = (e: Event) => {
        e.preventDefault();
        if (favs.has(entry.name)) favs.delete(entry.name);
        else favs.add(entry.name);
        this.app.updateSetting("fav_characters", [...favs]);
        redraw();
      };
      btn.addEventListener("contextmenu", toggleFav);
      let pressTimer: number | null = null;
      btn.addEventListener("touchstart", () => {
        suppressClick = false;
        if (pressTimer !== null) window.clearTimeout(pressTimer);
        pressTimer = window.setTimeout(() => {
          pressTimer = null;
          suppressClick = true;
          toggleFav(new Event("contextmenu"));
        }, 600);
      });
      btn.addEventListener("touchend", (e) => {
        if (pressTimer !== null) {
          window.clearTimeout(pressTimer);
          pressTimer = null;
        }
        if (suppressClick) e.preventDefault();
      });
      btn.addEventListener("touchcancel", () => {
        if (pressTimer !== null) {
          window.clearTimeout(pressTimer);
          pressTimer = null;
        }
      });
      grid.appendChild(btn);
    }
    section.appendChild(grid);
    return section;
  }

  private openServerForm(): void {
    const s = this.app.settings;
    const body = make("div", "form");
    const channel = this.field(body, "Channel", s.channel);
    const password = this.field(body, "Channel password (optional)", s.password, "password");
    const server = this.field(body, "IRC server", s.irc_server);
    const port = this.field(body, "IRC port", String(s.irc_server_port));
    const ws = this.field(body, "WebSocket URL (gateway or IRCv3 endpoint)", s.ws_url);
    const note = make(
      "p",
      "hint",
      "Browsers cannot open raw IRC sockets. The public default is ws://lyricaltokarev.com:8090; the local dev stack uses ws://127.0.0.1:8090.",
    );
    const actions = make("div", "modal-actions");
    const cancel = make("button", "", "Cancel");
    const save = make("button", "primary", "Save");
    actions.append(cancel, save);
    body.append(note, actions);
    const handle = this.openModal("Choose server", body);
    cancel.addEventListener("click", handle.close);
    save.addEventListener("click", () => {
      const ch = channel.value.trim();
      const p = Number(port.value.trim());
      if (!ch.startsWith("#")) {
        this.toast("Channel must start with #.", "error");
        return;
      }
      if (!Number.isFinite(p) || p <= 0 || p > 65535) {
        this.toast("Port must be a number between 1 and 65535.", "error");
        return;
      }
      this.app.updateSetting("channel", ch);
      this.app.updateSetting("password", password.value);
      this.app.updateSetting("irc_server", server.value.trim());
      this.app.updateSetting("irc_server_port", Math.round(p));
      this.app.updateSetting("ws_url", ws.value.trim());
      this.toast("Server settings saved.");
      handle.close();
    });
  }

  private field(parent: HTMLElement, label: string, value: string, type = "text"): HTMLInputElement {
    const wrap = make("label", "field");
    wrap.appendChild(document.createTextNode(label));
    const input = make("input") as HTMLInputElement;
    input.type = type;
    input.value = value;
    wrap.appendChild(input);
    parent.appendChild(wrap);
    return input;
  }

  private async openTextFile(file: string, title: string): Promise<void> {
    let text = "";
    try {
      const res = await fetch(`/assets/${file}`);
      if (res.ok) text = await res.text();
    } catch {
      // fall through
    }
    if (!text) text = `${file} was not found in the asset folder.`;
    const body = make("div", "text-file");
    for (const raw of text.split(/\r?\n/)) {
      const line = make("p");
      const match = raw.match(/^\[u\](.*?)\[\/u\]\s*(.*)$/i);
      if (match) {
        const u = make("u", "", match[1]);
        line.append(u, document.createTextNode(` ${match[2]}`));
      } else {
        line.textContent = raw.replace(/\[\/?[ubi]\]/gi, "");
      }
      body.appendChild(line);
    }
    this.openModal(title, body, { wide: true });
  }

  // --------------------------------------------------------- main modals

  private openContextMenu(x: number, y: number): void {
    document.querySelectorAll(".context-menu").forEach((n) => n.remove());
    const menu = make("div", "context-menu");
    const add = (label: string, fn: () => void) => {
      const btn = make("button", "", label);
      btn.addEventListener("click", () => {
        menu.remove();
        fn();
      });
      menu.appendChild(btn);
    };
    add("Location", () => this.openLocationPicker());
    add("Character", () => void this.openCharacterSelect(false));
    add("Settings", () => this.openSettings());
    add("Inventory", () => this.openInventory());
    add("DLC", () => this.openDLC());
    add("Disconnect", () => this.app.disconnect());
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, window.innerWidth - rect.width - 8)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - rect.height - 8)}px`;
    const dismiss = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node)) {
        menu.remove();
        document.removeEventListener("mousedown", dismiss);
      }
    };
    window.setTimeout(() => document.addEventListener("mousedown", dismiss), 0);
  }

  private openLocationPicker(): void {
    const body = make("div", "location-picker");
    const locationPane = make("div", "location-picker-locations");
    const sublocationPane = make("div", "location-picker-sublocations");
    body.append(locationPane, sublocationPane);

    const names = this.app.assets.locationNames();
    const current = this.app.local?.location ?? this.app.loginLocation;
    const initial = names.includes(current) ? current : (names[0] ?? "");
    let handle: ModalHandle | null = null;
    const locationButtons: HTMLButtonElement[] = [];

    const selectLocation = (name: string) => {
      for (const btn of locationButtons) {
        const active = btn.dataset.location === name;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
      }
      this.renderSublocations(sublocationPane, name, (sub) => {
        if (this.app.local?.location === name) {
          if (sub) this.app.setSublocation(sub);
        } else {
          void this.app.moveTo(name, sub ?? undefined);
        }
        handle?.close();
      });
    };

    for (const name of names) {
      const btn = make("button", "location-choice", name);
      btn.type = "button";
      btn.dataset.location = name;
      btn.addEventListener("click", () => selectLocation(name));
      locationButtons.push(btn);
      locationPane.appendChild(btn);
    }

    selectLocation(initial);
    handle = this.openModal("Move to location", body, {
      wide: true,
      subtitle: "Choose a location, then pick a sublocation to move there.",
    });
  }

  private renderSublocations(
    host: HTMLElement,
    location: string,
    onPick: (sub: string | null) => void,
  ): void {
    clearNode(host);
    const heading = make("div", "sublocation-heading");
    heading.append(make("h3", "", "Sublocations"), make("span", "sublocation-location", location));
    host.appendChild(heading);

    const subs = this.app.assets.location(location)?.subs ?? [];
    if (!subs.length) {
      host.appendChild(make("p", "hint", "No sublocations are available here."));
      const move = make("button", "primary", `Move to ${location}`);
      move.addEventListener("click", () => onPick(null));
      host.appendChild(move);
      return;
    }

    host.appendChild(make("p", "hint", "Choose a thumbnail to see the scene and move there."));
    const grid = make("div", "sublocation-grid");
    for (const sub of subs) {
      const card = make("button", "sublocation-card");
      card.type = "button";
      card.title = `${sub} · ${location}`;
      const thumb = make("img", "sublocation-thumb") as HTMLImageElement;
      thumb.src = this.app.assets.sublocationFile(location, sub);
      thumb.alt = "";
      thumb.loading = "lazy";
      thumb.decoding = "async";
      card.append(thumb, make("span", "sublocation-name", sub));
      if (this.app.local?.location === location && this.app.local.chosenSublocation === sub) {
        card.classList.add("active");
        card.setAttribute("aria-current", "true");
      }
      card.addEventListener("click", () => onPick(sub));
      grid.appendChild(card);
    }
    host.appendChild(grid);
  }

  private openUserPopup(user: UserState): void {
    const body = make("div", "user-popup");
    const entry = user.character ? this.app.assets.characterEntry(user.character) : null;
    const avatar = make("img", "user-avatar") as HTMLImageElement;
    avatar.src = this.app.assets.avatarUrl(user.character ?? "RedHerring");
    avatar.alt = "";
    const info = make("div", "user-info");
    info.append(
      make("div", "", `Character: ${entry?.display ?? user.character ?? "Unknown"}`),
      make("div", "", `Location: ${user.location ?? "Unknown"}`),
      make("div", "", `Sublocation: ${user.sublocation || "Unknown"}`),
    );
    const actions = make("div", "modal-actions");
    const warp = make("button", "primary", "Warp");
    warp.addEventListener("click", () => {
      void this.app.warpTo(user.username);
      handle.close();
    });
    const pm = make("button", "", "Private message");
    pm.addEventListener("click", () => {
      handle.close();
      this.openPM(user.username);
    });
    actions.append(warp, pm);
    body.append(avatar, info, actions);
    const handle = this.openModal(user.username, body);
  }

  private openChoice(prompt: ChoicePrompt): void {
    const body = make("div", "choice");
    body.appendChild(make("p", "choice-question", prompt.text));
    const whisperLabel = make("label", "check");
    const whisper = make("input") as HTMLInputElement;
    whisper.type = "checkbox";
    whisperLabel.append(whisper, document.createTextNode(" Whisper the answer"));
    body.appendChild(whisperLabel);
    const options = make("div", "choice-options");
    let answered = false;
    for (const option of prompt.options) {
      const btn = make("button", "choice-option", option);
      btn.addEventListener("click", () => {
        answered = true;
        handle.close();
        this.app.answerChoice(option, whisper.checked);
      });
      options.appendChild(btn);
    }
    body.appendChild(options);
    body.appendChild(make("p", "hint", "Closing this window without choosing refuses the question."));
    const handle = this.openModal(`Choice from ${prompt.sender}`, body, {
      onClose: () => {
        if (!answered) this.app.refuseChoice();
      },
    });
  }

  private openInventory(): void {
    const body = make("div", "inventory");
    const head = make("div", "inventory-head");
    const add = make("button", "primary", "+ New item");
    add.addEventListener("click", () => {
      handle.close();
      this.openItemCreator();
    });
    head.appendChild(add);
    body.appendChild(head);
    const list = make("div", "inventory-list");
    if (!this.app.inventory.length) list.appendChild(make("p", "hint", "Your inventory is empty."));
    for (const item of this.app.inventory) {
      const row = make("div", "inventory-row");
      const name = make("button", "inventory-name", item.name);
      name.addEventListener("click", () => this.openItemPopup(item));
      const del = make("button", "small-btn", "X");
      del.title = "Delete";
      del.addEventListener("click", () => {
        this.app.deleteInventoryItem(item.name);
        handle.close();
        this.openInventory();
      });
      row.append(name, del);
      list.appendChild(row);
    }
    body.appendChild(list);
    const handle = this.openModal("Inventory", body, { wide: true });
  }

  private openItemCreator(): void {
    const body = make("div", "form");
    const name = this.field(body, "Name", "");
    const desc = this.field(body, "Description", "");
    const link = this.field(body, "Image link (https)", "");
    const actions = make("div", "modal-actions");
    const cancel = make("button", "", "Cancel");
    const create = make("button", "primary", "Create");
    actions.append(cancel, create);
    body.appendChild(actions);
    const handle = this.openModal("Create item", body);
    cancel.addEventListener("click", handle.close);
    create.addEventListener("click", () => {
      const combined =
        name.value.length + desc.value.length + link.value.length + (this.app.local?.username.length ?? 0);
      if (!name.value.trim()) {
        this.toast("An item needs a name.", "error");
        return;
      }
      if (combined > 420) {
        this.toast("Name + description + link + owner must be 420 characters or fewer.", "error");
        return;
      }
      this.app.addInventoryItem({
        name: name.value.trim(),
        description: desc.value,
        imageLink: link.value.trim(),
        owner: this.app.local?.username ?? "",
      });
      this.refreshToolbar();
      handle.close();
      this.openInventory();
    });
  }

  private openItemPopup(item: InventoryItem): void {
    const body = make("div", "item-popup");
    body.appendChild(make("h3", "", `${item.name} created by ${item.owner}`));
    const content = make("div", "item-content");
    const url = safeHttpUrl(item.imageLink);
    if (url) {
      const img = make("img", "item-image") as HTMLImageElement;
      img.src = url;
      img.alt = item.name;
      img.referrerPolicy = "no-referrer";
      img.loading = "lazy";
      img.addEventListener("click", () => window.open(url, "_blank", "noopener,noreferrer"));
      content.appendChild(img);
    } else {
      content.appendChild(make("div", "item-no-image", "No image"));
    }
    content.appendChild(make("p", "item-desc", item.description));
    body.appendChild(content);
    this.openModal("Item", body, { wide: true });
  }

  private openDLC(): void {
    const body = make("div", "dlc");
    if (!this.app.dlc.size) body.appendChild(make("p", "hint", "No downloadable characters have been advertised."));
    for (const item of this.app.dlc.values()) {
      const row = make("div", "dlc-row");
      const label = make("div", "dlc-name", `${item.name}${item.version ? ` (v${item.version})` : ""}`);
      const open = make("button", "small-btn", "Open link");
      open.addEventListener("click", () => {
        const url = safeHttpUrl(item.link);
        if (url) window.open(url, "_blank", "noopener,noreferrer");
        else this.toast("That DLC link is not http(s).", "error");
      });
      row.append(label, open);
      body.appendChild(row);
    }
    body.appendChild(
      make(
        "p",
        "hint",
        "Links are shown only; this client never downloads or executes DLC automatically. Missing characters render as RedHerring.",
      ),
    );
    this.openModal("Downloadable characters", body, { wide: true });
  }

  // ------------------------------------------------------------ settings

  private openSettings(tab: "display" | "sound" | "other" | "favorites" = "display"): void {
    const body = make("div", "settings");
    const tabs = make("div", "settings-tabs");
    const content = make("div", "settings-content");
    const names: { id: typeof tab; label: string }[] = [
      { id: "display", label: "Display" },
      { id: "sound", label: "Sound" },
      { id: "other", label: "Other" },
      { id: "favorites", label: "Favorites" },
    ];
    const draw = () => {
      for (const b of tabs.querySelectorAll("button")) {
        b.classList.toggle("active", (b as HTMLElement).dataset.tab === tab);
      }
      clearNode(content);
      if (tab === "display") this.settingsDisplay(content);
      else if (tab === "sound") this.settingsSound(content);
      else if (tab === "other") this.settingsOther(content);
      else this.settingsFavorites(content);
    };
    for (const n of names) {
      const btn = make("button", "", n.label);
      btn.dataset.tab = n.id;
      btn.addEventListener("click", () => {
        tab = n.id;
        draw();
      });
      tabs.appendChild(btn);
    }
    body.append(tabs, content);
    draw();
    this.openModal("Settings", body, { wide: true });
  }

  private settingsDisplay(body: HTMLElement): void {
    body.appendChild(
      this.checkbox("RPG mode: show character display names instead of usernames", this.app.settings.rpg_mode, (v) => {
        this.app.updateSetting("rpg_mode", v);
        this.applyTextboxMode();
      }),
    );

    const character = this.app.local?.character;
    const canEdit = Boolean(character);
    body.appendChild(make("h4", "", "Character position"));
    const actions = make("div", "settings-actions");
    const edit = make("button", "primary", "Edit my character position…");
    edit.disabled = !canEdit;
    edit.addEventListener("click", () => void this.editMode.start());
    const reset = make("button", "small-btn", "Reset my character position");
    reset.disabled = !canEdit;
    reset.addEventListener("click", () => {
      if (character) this.app.resetSpriteTransform(character);
    });
    actions.append(edit, reset);
    body.append(
      actions,
      make(
        "p",
        "hint",
        canEdit
          ? "Move, resize and rotate your own character. Other MOWEB users will see it; desktop MO users will not."
          : "Log in and be on stage to edit your character position.",
      ),
      this.checkbox(
        "Share my character adjustments with other MOWEB users",
        this.app.settings.share_transform,
        (v) => this.app.setShareTransform(v),
      ),
      this.checkbox(
        "Show other players' character adjustments",
        this.app.settings.show_remote_transforms,
        (v) => this.app.setShowRemoteTransforms(v),
      ),
    );

    body.appendChild(
      this.checkbox("NVL format: show recent messages in a large novel-style textbox", this.app.settings.nvl_mode, (v) => {
        this.app.updateSetting("nvl_mode", v);
        this.applyTextboxMode();
      }),
    );
    body.appendChild(
      make("p", "hint", "NVL format collects recent chat lines in one large textbox over the stage."),
    );
  }

  private settingsSound(body: HTMLElement): void {
    const s = this.app.settings;
    body.append(
      this.sliderRow("Blip volume", 0, 100, s.blip_volume, (v) => this.app.updateSetting("blip_volume", v)),
      this.sliderRow("Music volume", 0, 100, s.music_volume, (v) => this.app.updateSetting("music_volume", v)),
      this.sliderRow("Effect volume", 0, 100, s.effect_volume, (v) => this.app.updateSetting("effect_volume", v)),
    );
  }

  private settingsOther(body: HTMLElement): void {
    const s = this.app.settings;
    body.append(
      this.sliderRow("OOC notification delay (seconds)", 1, 300, s.ooc_notif_delay, (v) =>
        this.app.updateSetting("ooc_notif_delay", v),
      ),
      this.sliderRow("Textbox speed (characters/second)", 1, 60, s.textbox_speed, (v) =>
        this.app.updateSetting("textbox_speed", v),
      ),
      this.sliderRow("Textbox transparency", 0, 100, s.textbox_transparency, (v) => {
        this.app.updateSetting("textbox_transparency", v);
        this.setTransparency(v);
      }),
    );
    body.append(
      this.checkbox("Instant text", s.instant_text, (v) => this.app.updateSetting("instant_text", v)),
      this.checkbox("Log auto-scrolling", s.log_scrolling, (v) => this.app.updateSetting("log_scrolling", v)),
      this.checkbox("OOC auto-scrolling", s.ooc_scrolling, (v) => this.app.updateSetting("ooc_scrolling", v)),
      this.checkbox("Censor NSFW sprites", s.nsfw_mode, (v) => this.app.updateSetting("nsfw_mode", v)),
      this.checkbox("Censor spoiler sprites", s.spoiler_mode, (v) => this.app.updateSetting("spoiler_mode", v)),
      this.checkbox("Sprite tooltips", s.sprite_tooltips, (v) => this.app.updateSetting("sprite_tooltips", v)),
      this.checkbox("Suppress rainbow (pastel colors)", s.suppress_rainbow, (v) =>
        this.app.updateSetting("suppress_rainbow", v),
      ),
    );
    body.appendChild(make("h4", "", "Whitelisted series (spoilers revealed)"));
    const series = this.app.assets.seriesList();
    const wrap = make("div", "multi-list");
    for (const name of series) {
      const checked = s.whitelisted_series.includes(name);
      const label = make("label", "check");
      const input = make("input") as HTMLInputElement;
      input.type = "checkbox";
      input.checked = checked;
      input.addEventListener("change", () => {
        const set = new Set(this.app.settings.whitelisted_series);
        if (input.checked) set.add(name);
        else set.delete(name);
        this.app.updateSetting("whitelisted_series", [...set]);
      });
      label.append(input, document.createTextNode(` ${name}`));
      wrap.appendChild(label);
    }
    body.appendChild(wrap);

    body.appendChild(make("h4", "", "Keybindings"));
    const kb = s.keybindings;
    for (const key of ["open_character_select", "open_inventory", "refresh"] as const) {
      const label = make("label", "field");
      label.appendChild(document.createTextNode(key.replace(/_/g, " ")));
      const input = make("input") as HTMLInputElement;
      input.value = kb[key];
      input.addEventListener("change", () => {
        this.app.updateSetting("keybindings", { ...this.app.settings.keybindings, [key]: input.value.trim() });
      });
      label.appendChild(input);
      body.appendChild(label);
    }
  }

  private settingsFavorites(body: HTMLElement): void {
    const s = this.app.settings;
    const charWrap = make("div", "multi-list");
    for (const c of this.app.assets.characterIndex) {
      const label = make("label", "check");
      const input = make("input") as HTMLInputElement;
      input.type = "checkbox";
      input.checked = s.fav_characters.includes(c.name);
      input.addEventListener("change", () => {
        const set = new Set(this.app.settings.fav_characters);
        if (input.checked) set.add(c.name);
        else set.delete(c.name);
        this.app.updateSetting("fav_characters", [...set]);
      });
      label.append(input, document.createTextNode(` ${c.display}`));
      charWrap.appendChild(label);
    }
    body.appendChild(make("h4", "", "Favorite characters"));
    body.appendChild(charWrap);

    const sfxWrap = make("div", "multi-list");
    for (const file of this.app.assets.sfxList()) {
      const label = make("label", "check");
      const input = make("input") as HTMLInputElement;
      input.type = "checkbox";
      input.checked = s.fav_sfx.includes(file);
      input.addEventListener("change", () => {
        const set = new Set(this.app.settings.fav_sfx);
        if (input.checked) set.add(file);
        else set.delete(file);
        this.app.updateSetting("fav_sfx", [...set]);
        this.refreshToolbar();
      });
      label.append(input, document.createTextNode(` ${file}`));
      sfxWrap.appendChild(label);
    }
    body.appendChild(make("h4", "", "Favorite SFX"));
    body.appendChild(sfxWrap);

    const loc = this.app.local?.location ?? this.app.loginLocation;
    const subs = this.app.assets.location(loc)?.subs ?? [];
    const subWrap = make("div", "multi-list");
    for (const sub of subs) {
      const key = `${loc}_${sub}`;
      const label = make("label", "check");
      const input = make("input") as HTMLInputElement;
      input.type = "checkbox";
      input.checked = s.fav_subloc.includes(key);
      input.addEventListener("change", () => {
        const set = new Set(this.app.settings.fav_subloc);
        if (input.checked) set.add(key);
        else set.delete(key);
        this.app.updateSetting("fav_subloc", [...set]);
        if (this.leftTab === "preview") this.renderPreview();
      });
      label.append(input, document.createTextNode(` ${sub}`));
      subWrap.appendChild(label);
    }
    body.appendChild(make("h4", "", `Favorite sublocations (${loc})`));
    body.appendChild(subWrap);
  }

  // ---------------------------------------------------------------- PMs

  private openPM(initialNick?: string): void {
    if (initialNick && !this.app.conversations.has(initialNick)) {
      this.app.conversations.set(initialNick, []);
    }
    if (this.pmModal) {
      if (initialNick) {
        this.pmModal.nick = initialNick;
        this.unreadPM.delete(initialNick);
        this.renderPM();
      }
      return;
    }
    this.app.audio.playGeneral("codecopen");
    const body = make("div", "pm");
    const list = make("div", "pm-list");
    const chat = make("div", "pm-chat");
    body.append(list, chat);
    const handle = this.openModal("Private messages", body, {
      wide: true,
      onClose: () => {
        this.app.audio.playGeneral("codecover");
        this.pmModal = null;
        this.pmFlag = false;
      },
    });
    this.pmModal = { root: handle.root, body: handle.body, nick: initialNick ?? null, close: handle.close };
    this.renderPM();
  }

  private renderPM(): void {
    const modal = this.pmModal;
    if (!modal) return;
    const body = modal.body.querySelector(".pm") as HTMLElement | null;
    if (!body) return;
    const list = body.querySelector(".pm-list") as HTMLElement;
    const chat = body.querySelector(".pm-chat") as HTMLElement;
    chat.setAttribute("role", "log");
    chat.setAttribute("aria-live", "polite");
    chat.setAttribute("aria-relevant", "additions");
    chat.setAttribute("aria-label", "Private messages");
    clearNode(list);
    clearNode(chat);
    const nicks = [...this.app.conversations.keys()].sort();
    if (!nicks.length) list.appendChild(make("p", "hint", "No conversations yet."));
    for (const nick of nicks) {
      const btn = make("button", "pm-convo");
      if (nick === modal.nick) btn.classList.add("active");
      if (this.unreadPM.has(nick)) btn.classList.add("unread");
      btn.textContent = nick;
      btn.addEventListener("click", () => {
        modal.nick = nick;
        this.unreadPM.delete(nick);
        this.renderPM();
        this.updateUnreadPM();
      });
      list.appendChild(btn);
    }
    if (!modal.nick) {
      chat.appendChild(make("p", "hint", "Pick a conversation or open PM from the Online tab."));
      return;
    }
    const history = make("div", "pm-history");
    for (const msg of this.app.conversations.get(modal.nick) ?? []) {
      const line = make("div", "pm-line");
      const mine = msg.from === this.app.local?.username;
      if (mine) line.classList.add("mine");
      const avatar = make("img", "pm-avatar") as HTMLImageElement;
      const charName = mine ? this.app.local?.character : this.app.users.get(msg.from)?.character;
      avatar.src = this.app.assets.avatarUrl(charName ?? "RedHerring");
      avatar.alt = "";
      const text = make("div", "pm-text");
      text.appendChild(make("span", "pm-from", `${msg.from}: `));
      this.appendLinkedText(text, msg.text);
      line.append(avatar, text);
      history.appendChild(line);
    }
    const inputRow = make("div", "pm-input-row");
    const input = make("input") as HTMLInputElement;
    input.placeholder = `Message ${modal.nick}…`;
    input.maxLength = 400;
    const send = make("button", "primary", "Send");
    const doSend = () => {
      const text = input.value;
      input.value = "";
      this.app.sendPM(modal.nick!, text);
      input.focus();
    };
    send.addEventListener("click", doSend);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        doSend();
      }
    });
    inputRow.append(input, send);
    chat.append(history, inputRow);
    history.scrollTop = history.scrollHeight;
    input.focus();
    this.unreadPM.delete(modal.nick);
    this.updateUnreadPM();
  }

  private updateUnreadPM(): void {
    const localName = this.app.local?.username;
    for (const [nick, messages] of this.app.conversations) {
      const last = messages[messages.length - 1];
      if (!last) continue;
      if (last.from !== localName && !this.pmModal) {
        this.unreadPM.add(nick);
      }
    }
    if (this.rightTab === "online") {
      const rows = $("right-panel").querySelectorAll(".online-row");
      rows.forEach((row) => {
        const name = (row as HTMLElement).dataset.username ?? "";
        row.querySelector(".pm-btn")?.classList.toggle("unread", this.unreadPM.has(name));
      });
    }
  }

  // --------------------------------------------------------- notifications

  private flashTitle(message: string): void {
    if (!document.hidden) return;
    if (this.titleFlashTimer !== null) window.clearInterval(this.titleFlashTimer);
    let flip = false;
    this.titleFlashTimer = window.setInterval(() => {
      document.title = flip ? this.originalTitle : message;
      flip = !flip;
    }, 1000);
    window.setTimeout(() => this.restoreTitle(), 15000);
  }

  private restoreTitle(): void {
    if (this.titleFlashTimer !== null) window.clearInterval(this.titleFlashTimer);
    this.titleFlashTimer = null;
    document.title = this.originalTitle;
  }

  private notifyOS(title: string, body: string): void {
    if (!document.hidden) return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      new Notification(title, { body });
    } catch {
      // ignore
    }
  }
}

function colorHex(name: string): string {
  switch (name) {
    case "red":
      return "ff3333";
    case "blue":
      return "00adfc";
    case "golden":
      return "ffd700";
    case "green":
      return "00cd00";
    case "purple":
      return "8b6fba";
    default:
      return "ffffff";
  }
}

function firstHttpUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s<>"']+/i);
  if (!m) return null;
  return safeHttpUrl(m[0]);
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard permission can be denied; ignore.
  }
}

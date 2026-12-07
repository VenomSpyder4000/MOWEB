export interface Settings {
  // Display
  rpg_mode: boolean;
  nvl_mode: boolean;
  // Sound
  blip_volume: number;
  music_volume: number;
  effect_volume: number;
  musiccache: boolean;
  // Other
  ooc_notif_delay: number;
  log_scrolling: boolean;
  ooc_scrolling: boolean;
  instant_text: boolean;
  spoiler_mode: boolean;
  nsfw_mode: boolean;
  sprite_tooltips: boolean;
  suppress_rainbow: boolean;
  textbox_speed: number;
  textbox_transparency: number;
  whitelisted_series: string[];
  last_username: string;
  last_location: string;
  last_sublocation: string;
  last_character: string;
  fav_characters: string[];
  fav_sfx: string[];
  fav_subloc: string[];
  // Commands and keys
  command_shortcuts: Record<string, string>;
  keybindings: {
    open_character_select: string;
    open_inventory: string;
    refresh: string;
  };
  // Server
  irc_server: string;
  irc_server_port: number;
  ws_url: string;
  channel: string;
  password: string;
  // Music player
  loop_music: boolean;
  hide_music_title: boolean;
  download_music: boolean;
}

const STORAGE_KEY = "mysteryonline-web-settings-v1";
const LEGACY_CHANNEL = "##mysteryonlinetest";

/** Public Mystery Online endpoint, used for normal hosted builds. */
export const DEFAULT_WS_URL = "ws://lyricaltokarev.com:8090";
export const DEFAULT_CHANNEL = "#mysterychannel";
/** `npm run dev:local` starts a gateway on this address. */
export const LOCAL_WS_URL = "ws://127.0.0.1:8090";

function isLocalDevHost(): boolean {
  if (typeof window === "undefined" || !window.location) return false;
  const host = window.location.hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

export function defaultSettings(): Settings {
  return {
    rpg_mode: false,
    nvl_mode: false,
    blip_volume: 100,
    music_volume: 100,
    effect_volume: 100,
    musiccache: false,
    ooc_notif_delay: 60,
    log_scrolling: true,
    ooc_scrolling: true,
    instant_text: false,
    spoiler_mode: true,
    nsfw_mode: true,
    sprite_tooltips: true,
    suppress_rainbow: false,
    textbox_speed: 60,
    textbox_transparency: 60,
    whitelisted_series: [],
    last_username: "YourUsernameHere",
    last_location: "Hakuryou",
    last_sublocation: "Aqua1",
    last_character: "RedHerring",
    fav_characters: [],
    fav_sfx: [],
    fav_subloc: [],
    command_shortcuts: { ">": "/color green '>" },
    keybindings: {
      open_character_select: "alt+p",
      open_inventory: "alt+i",
      refresh: "alt+r",
    },
    irc_server: "irc.swiftirc.net",
    irc_server_port: 6666,
    // Hosted builds use the public MO gateway; localhost keeps the offline dev
    // stack working without extra configuration.
    ws_url: isLocalDevHost() ? LOCAL_WS_URL : DEFAULT_WS_URL,
    channel: DEFAULT_CHANNEL,
    password: "",
    loop_music: true,
    hide_music_title: false,
    download_music: true,
  };
}

export class SettingsStore {
  value: Settings;
  private listeners = new Set<() => void>();

  constructor() {
    this.value = this.load();
  }

  private load(): Settings {
    const defaults = defaultSettings();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<Settings>;
      // Carry users who saved the old empty-state defaults over to the public
      // endpoint, without touching custom server settings.
      if (parsed.ws_url === LOCAL_WS_URL && defaults.ws_url !== LOCAL_WS_URL) {
        parsed.ws_url = defaults.ws_url;
      }
      if (parsed.channel === LEGACY_CHANNEL) parsed.channel = defaults.channel;
      return {
        ...defaults,
        ...parsed,
        keybindings: { ...defaults.keybindings, ...(parsed.keybindings ?? {}) },
        command_shortcuts: { ...defaults.command_shortcuts, ...(parsed.command_shortcuts ?? {}) },
      };
    } catch {
      return defaults;
    }
  }

  save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.value));
    } catch {
      // Storage may be unavailable (private mode); settings remain in memory.
    }
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.value[key] = value;
    this.save();
    this.emit();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** Desktop's exponential volume curve: (slider / 100)^2. */
  volume(which: "blip" | "music" | "effect"): number {
    const slider =
      which === "blip" ? this.value.blip_volume : which === "music" ? this.value.music_volume : this.value.effect_volume;
    return Math.max(0, Math.min(1, slider / 100)) ** 2;
  }
}

import { clampTransform, type SpriteTransform } from "./transform";

export interface Settings {
  // Display
  rpg_mode: boolean;
  nvl_mode: boolean;
  share_transform: boolean;
  show_remote_transforms: boolean;
  sprite_transforms: Record<string, SpriteTransform>;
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

/** Web clients exchange sprite transforms in a companion channel. */
export function companionChannel(main: string): string {
  return `${main}-web`;
}

/** Validate everything from localStorage so bad JSON cannot break rendering. */
export function sanitizeSpriteTransforms(value: unknown): Record<string, SpriteTransform> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, SpriteTransform> = {};
  for (const [character, raw] of Object.entries(value)) {
    if (!character || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Partial<SpriteTransform>;
    if (typeof entry.x !== "number" || typeof entry.y !== "number") continue;
    if (typeof entry.scale !== "number" || typeof entry.rotation !== "number") continue;
    out[character] = clampTransform(entry);
  }
  return out;
}

export function getSpriteTransform(settings: Settings, character: string | null | undefined): SpriteTransform {
  if (!character) return { x: 0, y: 0, scale: 1, rotation: 0 };
  const saved = settings.sprite_transforms[character];
  return saved ? { ...saved } : { x: 0, y: 0, scale: 1, rotation: 0 };
}

function isLocalDevHost(): boolean {
  if (typeof window === "undefined" || !window.location) return false;
  const host = window.location.hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

export function defaultSettings(): Settings {
  return {
    rpg_mode: false,
    nvl_mode: false,
    share_transform: true,
    show_remote_transforms: true,
    sprite_transforms: {},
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
        share_transform:
          typeof parsed.share_transform === "boolean" ? parsed.share_transform : defaults.share_transform,
        show_remote_transforms:
          typeof parsed.show_remote_transforms === "boolean"
            ? parsed.show_remote_transforms
            : defaults.show_remote_transforms,
        sprite_transforms: sanitizeSpriteTransforms(parsed.sprite_transforms),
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

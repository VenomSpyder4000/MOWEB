import type { Settings } from "./settings";

export interface AtlasRegion {
  sheet: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Atlas {
  kind: string;
  sheets: Record<string, { width: number; height: number }>;
  regions: Record<string, AtlasRegion>;
}

export interface CharacterMeta {
  name: string;
  display: string;
  series: string;
  extraSeries: string[];
  link: string;
  version: string;
  avatar: string | null;
  sprites: Atlas;
  icons: Atlas;
  nsfw: string[];
  spoiler: Record<string, string[]>;
  cg: string[];
}

export interface CharacterIndexEntry {
  name: string;
  display: string;
  series: string;
  extraSeries: string[];
  link: string;
  version: string;
  avatar: string | null;
  spriteCount: number;
}

export interface LocationMeta {
  subs: string[];
  files: Record<string, string>;
  foreground: Record<string, string>;
}

export interface Manifest {
  version: number;
  generated: string;
  source: string;
  characters: CharacterIndexEntry[];
  locations: Record<string, LocationMeta>;
  sounds: { general: Record<string, string>; sfx: string[] };
  musicList: string | null;
  misc: Record<string, string>;
}

export interface SpriteRef {
  character: string;
  name: string;
  sheetUrl: string;
  /** Natural dimensions of the whole sheet, needed to scale regions. */
  sheetW: number;
  sheetH: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cg: boolean;
  nsfw: boolean;
  spoiler: boolean;
}

const BASE = import.meta.env.BASE_URL || "/";
const ENV_ASSET_BASE = String(import.meta.env.VITE_ASSET_BASE_URL || "").trim();

function normalizeAssetBase(value: string | null | undefined): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  return raw.endsWith("/") ? raw : `${raw}/`;
}

function runtimeAssetBase(): string | null {
  if (typeof window === "undefined") return null;
  const globalBase = (window as Window & { __MO_ASSET_BASE__?: string }).__MO_ASSET_BASE__;
  if (typeof globalBase === "string" && globalBase.trim()) return normalizeAssetBase(globalBase);
  const meta = document.querySelector<HTMLMetaElement>('meta[name="mo-asset-base"]');
  return normalizeAssetBase(meta?.content);
}

let assetBaseOverride: string | null = null;

/**
 * Base URL for the asset tree. Assets are fetched on demand from this origin:
 * the manifest first, then character metadata, then the atlas sheets a view
 * actually needs. Set VITE_ASSET_BASE_URL at build time, or provide
 * window.__MO_ASSET_BASE__ / <meta name="mo-asset-base"> at runtime.
 */
export function assetBaseUrl(): string {
  return (
    assetBaseOverride ??
    runtimeAssetBase() ??
    normalizeAssetBase(ENV_ASSET_BASE) ??
    normalizeAssetBase(`${BASE}assets`)!
  );
}

/** Override the asset origin (mainly for tests and embedding). */
export function setAssetBase(value: string | null): void {
  assetBaseOverride = normalizeAssetBase(value);
}

export function assetUrl(path: string): string {
  const raw = String(path);
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return raw;
  return `${assetBaseUrl()}${raw.replace(/^\/+/, "")}`;
}

export class AssetManager {
  manifest: Manifest | null = null;
  private characters = new Map<string, Promise<CharacterMeta>>();

  async init(): Promise<Manifest> {
    this.characters.clear();
    const res = await fetch(assetUrl("manifest.json"), { cache: "no-cache" });
    if (!res.ok) {
      throw new Error(
        "assets/manifest.json is missing. Make sure the asset server is running, or add assets under public/assets/.",
      );
    }
    this.manifest = (await res.json()) as Manifest;
    return this.manifest;
  }

  requireManifest(): Manifest {
    if (!this.manifest) throw new Error("Asset manifest not loaded");
    return this.manifest;
  }

  get locations(): Record<string, LocationMeta> {
    return this.requireManifest().locations;
  }

  get characterIndex(): CharacterIndexEntry[] {
    return this.requireManifest().characters;
  }

  hasLocation(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.locations, name);
  }

  location(name: string): LocationMeta | null {
    return this.locations[name] ?? null;
  }

  firstSublocation(location: string, preferred?: string): string {
    const loc = this.location(location);
    if (!loc) return "Missingno";
    if (preferred && loc.subs.includes(preferred)) return preferred;
    return loc.subs[0] ?? "Missingno";
  }

  sublocationFile(location: string, sub: string): string {
    const loc = this.location(location);
    const file = loc?.files[sub];
    if (file) return assetUrl(file);
    return assetUrl(this.requireManifest().misc.missingno ?? "misc_img/Missingno.jpg");
  }

  foregroundFile(location: string, sub: string): string | null {
    const loc = this.location(location);
    const file = loc?.foreground[sub];
    return file ? assetUrl(file) : null;
  }

  locationNames(): string[] {
    return Object.keys(this.locations).sort();
  }

  character(name: string): Promise<CharacterMeta> {
    const fallback = "RedHerring";
    const actual = this.characterIndex.some((c) => c.name === name) ? name : fallback;
    let p = this.characters.get(actual);
    if (!p) {
      const url = assetUrl(`characters/${encodeURIComponent(actual)}/character.json`);
      p = fetch(url, { cache: "no-cache" })
        .then((res) => {
          if (!res.ok) throw new Error(`Could not load character ${actual} (${res.status} for ${url}).`);
          return res.json() as Promise<CharacterMeta>;
        })
        .catch(async (err) => {
          if (actual !== fallback) return this.character(fallback);
          throw err;
        });
      this.characters.set(actual, p);
    }
    return p;
  }

  async hasCharacter(name: string): Promise<boolean> {
    return this.characterIndex.some((c) => c.name === name);
  }

  avatarUrl(name: string): string {
    const entry = this.characterIndex.find((c) => c.name === name);
    if (entry?.avatar) return assetUrl(entry.avatar);
    return assetUrl("characters/RedHerring/avatar.png");
  }

  characterEntry(name: string): CharacterIndexEntry | null {
    return this.characterIndex.find((c) => c.name === name) ?? null;
  }

  seriesList(): string[] {
    const set = new Set<string>(["OC"]);
    for (const c of this.characterIndex) {
      set.add(c.series);
      for (const s of c.extraSeries) set.add(s);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  spriteNames(meta: CharacterMeta): string[] {
    return Object.keys(meta.sprites.regions).sort();
  }

  iconNames(meta: CharacterMeta): string[] {
    return Object.keys(meta.icons.regions).sort();
  }

  /** Resolve a sprite with the desktop client's NSFW/spoiler/CG rules. */
  async resolveSprite(characterName: string, spriteName: string, settings: Settings): Promise<SpriteRef> {
    const meta = await this.character(characterName);
    return this.resolveFromMeta(meta, spriteName, settings);
  }

  async resolveFromMeta(meta: CharacterMeta, spriteName: string, settings: Settings): Promise<SpriteRef> {
    const region = meta.sprites.regions[spriteName];
    if (!region) return this.fallbackSprite(4);

    if (meta.name !== "RedHerring") {
      if (settings.nsfw_mode && meta.nsfw.includes(spriteName)) {
        return this.fallbackSprite(5);
      }
      if (settings.spoiler_mode) {
        const whitelist = new Set(settings.whitelisted_series);
        const hidden = Object.entries(meta.spoiler).some(
          ([series, sprites]) => !whitelist.has(series) && sprites.includes(spriteName),
        );
        if (hidden) return this.fallbackSprite(4);
      }
    }

    return {
      character: meta.name,
      name: spriteName,
      sheetUrl: assetUrl(`characters/${meta.name}/${region.sheet}`),
      sheetW: meta.sprites.sheets[region.sheet]?.width ?? region.x + region.w,
      sheetH: meta.sprites.sheets[region.sheet]?.height ?? region.y + region.h,
      x: region.x,
      y: region.y,
      w: region.w,
      h: region.h,
      cg: meta.cg.includes(spriteName),
      nsfw: settings.nsfw_mode && meta.nsfw.includes(spriteName),
      spoiler: false,
    };
  }

  /** Icons: spoiler icons are replaced by RedHerring's icon 4, as in the original. */
  async resolveIcon(meta: CharacterMeta, name: string, settings: Settings): Promise<SpriteRef> {
    if (settings.spoiler_mode) {
      const whitelist = new Set(settings.whitelisted_series);
      const hidden = Object.entries(meta.spoiler).some(
        ([series, sprites]) => !whitelist.has(series) && sprites.includes(name),
      );
      if (hidden) return this.iconRef(await this.character("RedHerring"), "4");
    }
    if (!meta.icons.regions[name]) return this.iconRef(await this.character("RedHerring"), "4");
    return this.iconRef(meta, name);
  }

  private async iconRef(meta: CharacterMeta, name: string): Promise<SpriteRef> {
    const region = meta.icons.regions[name] ?? meta.icons.regions["4"];
    if (!region) {
      const red = await this.character("RedHerring");
      const r = red.icons.regions["4"] ?? Object.values(red.icons.regions)[0];
      if (!r) throw new Error("RedHerring has no icons");
      return {
        character: red.name,
        name: "4",
        sheetUrl: assetUrl(`characters/${red.name}/${r.sheet}`),
        sheetW: red.icons.sheets[r.sheet]?.width ?? r.x + r.w,
        sheetH: red.icons.sheets[r.sheet]?.height ?? r.y + r.h,
        x: r.x,
        y: r.y,
        w: r.w,
        h: r.h,
        cg: false,
        nsfw: false,
        spoiler: false,
      };
    }
    return {
      character: meta.name,
      name,
      sheetUrl: assetUrl(`characters/${meta.name}/${region.sheet}`),
      sheetW: meta.icons.sheets[region.sheet]?.width ?? region.x + region.w,
      sheetH: meta.icons.sheets[region.sheet]?.height ?? region.y + region.h,
      x: region.x,
      y: region.y,
      w: region.w,
      h: region.h,
      cg: false,
      nsfw: false,
      spoiler: false,
    };
  }

  async fallbackSprite(name: string | number): Promise<SpriteRef> {
    const key = String(name);
    const red = await this.character("RedHerring");
    const region = red.sprites.regions[key] ?? red.sprites.regions["4"];
    if (!region) throw new Error("RedHerring has no sprites");
    return {
      character: red.name,
      name: red.sprites.regions[key] ? key : "4",
      sheetUrl: assetUrl(`characters/${red.name}/${region.sheet}`),
      sheetW: red.sprites.sheets[region.sheet]?.width ?? region.x + region.w,
      sheetH: red.sprites.sheets[region.sheet]?.height ?? region.y + region.h,
      x: region.x,
      y: region.y,
      w: region.w,
      h: region.h,
      cg: false,
      nsfw: false,
      spoiler: false,
    };
  }

  sfxList(): string[] {
    return this.requireManifest().sounds.sfx;
  }

  soundUrl(name: string): string | null {
    const url = this.requireManifest().sounds.general[name];
    return url ? assetUrl(url) : null;
  }

  misc(name: string): string | null {
    const path = this.requireManifest().misc[name];
    return path ? assetUrl(path) : null;
  }

  async musicList(): Promise<MusicSection[]> {
    const name = this.requireManifest().musicList;
    if (!name) return [];
    const res = await fetch(assetUrl(name), { cache: "no-cache" });
    if (!res.ok) return [];
    return (await res.json()) as MusicSection[];
  }
}

export interface MusicTrack {
  type: "track";
  name: string;
  url: string;
}
export interface MusicLabel {
  type: "label";
  text: string;
}
export type MusicItem = MusicTrack | MusicLabel;
export interface MusicSubsection {
  name: string;
  items: MusicItem[];
}
export interface MusicSection {
  name: string;
  subsections: MusicSubsection[];
  tracks: MusicItem[];
}

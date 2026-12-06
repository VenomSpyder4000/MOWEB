import { assetUrl } from "./assets";

const BLIP_MIN_INTERVAL_MS = 50;

/** Audio: decoded blips via Web Audio, one-shot effects, and music playback. */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private blipBuffer: AudioBuffer | null = null;
  private blipLoading: Promise<void> | null = null;
  private effectCache = new Map<string, HTMLAudioElement>();
  private soundResolver: ((name: string) => string | null) | null = null;
  private blipVolume = 1;
  private effectVolume = 1;
  private musicVolume = 1;
  private blipSource: AudioBufferSourceNode | null = null;
  private lastBlipAt = 0;

  /** Resolve a basename such as "red" to the URL recorded in manifest.json. */
  setSoundResolver(resolver: (name: string) => string | null): void {
    this.soundResolver = resolver;
  }

  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctor) this.ctx = new Ctor();
    }
    void this.ctx?.resume();
    void this.loadBlip();
  }

  setVolumes(v: { blip: number; effect: number; music: number }): void {
    this.blipVolume = v.blip;
    this.effectVolume = v.effect;
    this.musicVolume = v.music;
    this.music.setVolume(v.music);
  }

  private async loadBlip(): Promise<void> {
    if (this.blipBuffer || this.blipLoading) return this.blipLoading ?? Promise.resolve();
    this.blipLoading = (async () => {
      try {
        const res = await fetch(assetUrl("sounds/general/blip.wav"));
        if (!res.ok) return;
        const data = await res.arrayBuffer();
        this.blipBuffer = await this.ctx!.decodeAudioData(data);
      } catch {
        // Audio is optional; missing blip should not break chat.
      }
    })();
    return this.blipLoading;
  }

  playBlip(): void {
    if (!this.ctx || !this.blipBuffer) {
      void this.loadBlip();
      return;
    }
    if (this.blipVolume <= 0) return;
    // The typewriter can request a blip for every character. At high text
    // speeds that stacks many 80 ms copies into a buzz; cap the rate and keep
    // only one blip voice alive so it sounds like the desktop client.
    const now = performance.now();
    if (now - this.lastBlipAt < BLIP_MIN_INTERVAL_MS) return;
    this.lastBlipAt = now;
    try {
      this.blipSource?.stop();
    } catch {
      // Already stopped.
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.blipBuffer;
    const gain = this.ctx.createGain();
    gain.gain.value = this.blipVolume;
    src.connect(gain).connect(this.ctx.destination);
    src.onended = () => {
      if (this.blipSource === src) this.blipSource = null;
    };
    this.blipSource = src;
    src.start();
  }

  /** Play one of the sounds/general files by basename (red, gold, login, ...). */
  playGeneral(name: string, volume = this.effectVolume): void {
    const clean = name.replace(/\.[^.]+$/, "");
    const url = this.soundResolver?.(clean) ?? assetUrl(`sounds/general/${clean}.mp3`);
    this.playUrl(url, volume);
  }

  playSfx(fileName: string): void {
    this.playUrl(assetUrl(`sounds/sfx/${fileName}`), this.effectVolume);
  }

  playUrl(url: string, volume: number): void {
    if (volume <= 0) return;
    try {
      const audio = new Audio(url);
      audio.volume = Math.max(0, Math.min(1, volume));
      void audio.play().catch(() => {
        // Autoplay policy: the next user gesture will unlock playback.
      });
    } catch {
      // Ignore malformed URLs.
    }
  }

  private effect(name: string): HTMLAudioElement {
    let a = this.effectCache.get(name);
    if (!a) {
      const clean = name.replace(/\.[^.]+$/, "");
      const url = this.soundResolver?.(clean) ?? assetUrl(`sounds/general/${clean}.mp3`);
      a = new Audio(url);
      this.effectCache.set(name, a);
    }
    return a;
  }

  playEffect(name: string): void {
    const a = this.effect(name);
    a.volume = this.effectVolume;
    try {
      a.currentTime = 0;
    } catch {
      // not seekable yet
    }
    void a.play().catch(() => {});
  }

  readonly music = new MusicPlayer(() => this.musicVolume);
}

const MUSIC_EXTENSIONS = ["mp3", "wav", "ogg", "flac"];

export function isPlayableMusicUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return MUSIC_EXTENSIONS.some((ext) => lower.includes(ext)) || youtubeId(url) !== null;
}

function normalizeMusicUrl(url: string): string {
  let out = url.trim();
  // Dropbox share links: dl=0 streams an HTML page, dl=1 is the file.
  if (out.includes("dropbox.com") && /[?&]dl=0(?:&|$)/.test(out)) {
    out = out.replace(/([?&])dl=0(?:&|$)/, "$1dl=1");
  }
  if (window.location.protocol === "https:" && out.startsWith("http://")) {
    out = "https://" + out.slice(7);
  }
  return out;
}

function youtubeId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === "youtu.be" || host.endsWith(".youtu.be")) return u.pathname.slice(1) || null;
    if (host === "youtube.com" || host.endsWith(".youtube.com")) {
      if (u.pathname === "/watch") return u.searchParams.get("v");
      if (u.pathname.startsWith("/embed/")) return u.pathname.split("/")[2] ?? null;
      if (u.pathname.startsWith("/shorts/")) return u.pathname.split("/")[2] ?? null;
    }
  } catch {
    // fall through
  }
  return null;
}

type YTPlayer = {
  loadVideoById: (id: string) => void;
  stopVideo: () => void;
  setVolume: (v: number) => void;
  getVideoData?: () => { title?: string };
  destroy: () => void;
};

export class MusicPlayer {
  private audio: HTMLAudioElement | null = null;
  private yt: YTPlayer | null = null;
  private ytContainer: HTMLDivElement | null = null;
  private ytApiPromise: Promise<void> | null = null;
  private loop = true;
  private volumeFn: () => number;
  private currentKey = "";
  private loading = false;
  onTitle: ((title: string) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  onState: ((playing: boolean) => void) | null = null;

  constructor(volumeFn: () => number) {
    this.volumeFn = volumeFn;
  }

  setLoop(loop: boolean): void {
    this.loop = loop;
    if (this.audio) this.audio.loop = loop;
  }

  setVolume(v: number): void {
    if (this.audio) this.audio.volume = Math.max(0, Math.min(1, v));
    this.yt?.setVolume(Math.round(Math.max(0, Math.min(1, v)) * 100));
  }

  stop(): void {
    this.currentKey = "";
    this.loading = false;
    if (this.audio) {
      this.audio.pause();
      this.audio.src = "";
      this.audio = null;
    }
    this.yt?.stopVideo();
    this.onState?.(false);
  }

  async play(trackName: string, url: string): Promise<void> {
    if (!isPlayableMusicUrl(url)) {
      this.onError?.("That link is not a playable audio URL.");
      return;
    }
    const key = `${trackName}\n${url}`;
    if (this.loading || key === this.currentKey) return;
    this.loading = true;
    this.stop();
    const normalized = normalizeMusicUrl(url);
    try {
      const id = youtubeId(normalized);
      if (id) {
        await this.playYouTube(id);
      } else {
        await this.playAudio(normalized);
      }
      this.currentKey = key;
      this.onTitle?.(trackName);
      this.onState?.(true);
    } catch (err) {
      this.onError?.(`Could not play that track: ${String(err)}`);
    } finally {
      this.loading = false;
    }
  }

  private async playAudio(url: string): Promise<void> {
    const audio = new Audio();
    // Do not set crossOrigin here. Dropbox share links redirect through hosts
    // that omit CORS headers, and a plain media element can play them anyway.
    // Requesting CORS only makes the browser reject otherwise playable audio.
    audio.loop = this.loop;
    audio.volume = Math.max(0, Math.min(1, this.volumeFn()));
    audio.src = url;
    audio.addEventListener("error", () => this.onError?.("The audio file could not be loaded."));
    this.audio = audio;
    await audio.play();
  }

  private async playYouTube(id: string): Promise<void> {
    await this.loadYouTubeApi();
    if (!this.ytContainer) {
      this.ytContainer = document.createElement("div");
      this.ytContainer.className = "yt-player";
      document.body.appendChild(this.ytContainer);
    }
    if (!this.yt) {
      const YT = (window as unknown as { YT?: any }).YT;
      if (!YT) throw new Error("YouTube API unavailable");
      await new Promise<void>((resolve) => {
        this.yt = new YT.Player(this.ytContainer!, {
          height: "180",
          width: "320",
          videoId: id,
          playerVars: { autoplay: 1, controls: 0, loop: this.loop ? 1 : 0, playlist: id },
          events: {
            onReady: (e: { target: YTPlayer }) => {
              e.target.setVolume(Math.round(this.volumeFn() * 100));
              resolve();
            },
            onStateChange: (e: { data: number }) => this.onState?.(e.data === 1),
            onError: () => this.onError?.("YouTube blocked this video from embedding."),
          },
        });
      });
    } else {
      this.yt.loadVideoById(id);
    }
  }

  private loadYouTubeApi(): Promise<void> {
    if ((window as unknown as { YT?: unknown }).YT) return Promise.resolve();
    if (this.ytApiPromise) return this.ytApiPromise;
    this.ytApiPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => reject(new Error("Could not load the YouTube player"));
      (window as unknown as { onYouTubeIframeAPIReady?: () => void }).onYouTubeIframeAPIReady = () => resolve();
      document.head.appendChild(script);
    });
    return this.ytApiPromise;
  }
}

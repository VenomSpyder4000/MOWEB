import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioManager, MusicPlayer, isPlayableMusicUrl } from "../src/core/audio";

describe("music URL detection", () => {
  it("accepts audio extensions and all supported YouTube link forms", () => {
    expect(isPlayableMusicUrl("https://example.com/song.mp3")).toBe(true);
    expect(isPlayableMusicUrl("https://example.com/song.flac?download=1")).toBe(true);
    expect(isPlayableMusicUrl("https://youtu.be/dQw4w9WgXcQ")).toBe(true);
    expect(isPlayableMusicUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(true);
    expect(isPlayableMusicUrl("https://www.youtube.com/embed/dQw4w9WgXcQ")).toBe(true);
    expect(isPlayableMusicUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ")).toBe(true);
  });

  it("rejects lookalike hosts and non-audio pages", () => {
    expect(isPlayableMusicUrl("https://notyoutube.com/watch?v=dQw4w9WgXcQ")).toBe(false);
    expect(isPlayableMusicUrl("https://example.com/watch?v=dQw4w9WgXcQ")).toBe(false);
    expect(isPlayableMusicUrl("https://example.com/page")).toBe(false);
  });

  it("treats a watch query on an audio URL as audio", () => {
    expect(isPlayableMusicUrl("https://example.com/song.mp3?watch=1")).toBe(true);
    expect(isPlayableMusicUrl("https://example.com/watch/song.mp3")).toBe(true);
  });
});

interface FakeSource {
  buffer: unknown;
  onended: (() => void) | null;
  started: boolean;
  stopped: boolean;
  connect(node: unknown): unknown;
  start(): void;
  stop(): void;
}

describe("blip playback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throttles rapid blips and keeps one voice", () => {
    const sources: FakeSource[] = [];
    const destination = {};
    const ctx = {
      destination,
      createBufferSource: () => {
        const src: FakeSource = {
          buffer: null,
          onended: null,
          started: false,
          stopped: false,
          connect(node: unknown) {
            return node;
          },
          start() {
            this.started = true;
          },
          stop() {
            this.stopped = true;
          },
        };
        sources.push(src);
        return src;
      },
      createGain: () => ({
        gain: { value: 0 },
        connect: (node: unknown) => node,
      }),
    };
    const manager = new AudioManager() as any;
    manager.ctx = ctx;
    manager.blipBuffer = {};
    manager.blipVolume = 1;

    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(1000);
    manager.playBlip();
    now.mockReturnValue(1010);
    manager.playBlip();
    expect(sources).toHaveLength(1);

    now.mockReturnValue(1060);
    manager.playBlip();
    expect(sources).toHaveLength(2);
    expect(sources[0].stopped).toBe(true);
    expect(sources[1].started).toBe(true);
  });
});

describe("music playback", () => {
  it("does not request CORS for plain media", async () => {
    class FakeAudio {
      crossOrigin: string | null = null;
      loop = false;
      volume = 1;
      src = "";
      addEventListener(): void {}
      play(): Promise<void> {
        return Promise.resolve();
      }
      pause(): void {}
    }
    const originalAudio = (globalThis as any).Audio;
    const originalWindow = (globalThis as any).window;
    (globalThis as any).Audio = FakeAudio;
    (globalThis as any).window = { location: { protocol: "https:" } };
    try {
      const player = new MusicPlayer(() => 1);
      await player.play("Dropbox", "https://www.dropbox.com/s/abc/song.ogg?dl=1");
      const audio = (player as any).audio as FakeAudio;
      expect(audio.crossOrigin).toBeNull();
      expect(audio.src).toContain("dropbox.com");
      expect(audio.loop).toBe(true);
    } finally {
      (globalThis as any).Audio = originalAudio;
      (globalThis as any).window = originalWindow;
    }
  });
});

import { describe, expect, it } from "vitest";
import { isPlayableMusicUrl } from "../src/core/audio";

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

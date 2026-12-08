import { afterEach, describe, expect, it, vi } from "vitest";
import {
  companionChannel,
  DEFAULT_CHANNEL,
  DEFAULT_WS_URL,
  getSpriteTransform,
  LOCAL_WS_URL,
  SettingsStore,
  defaultSettings,
} from "../src/core/settings";

afterEach(() => vi.unstubAllGlobals());

describe("default server settings", () => {
  it("uses the public MO gateway and channel for hosted builds", () => {
    vi.stubGlobal("window", { location: { hostname: "mystery.lyricaltokarev.com" } });
    const settings = defaultSettings();
    expect(settings.ws_url).toBe(DEFAULT_WS_URL);
    expect(settings.ws_url).toBe("ws://lyricaltokarev.com:8090");
    expect(settings.channel).toBe(DEFAULT_CHANNEL);
    expect(settings.channel).toBe("#mysterychannel");
    expect(settings.irc_server).toBe("irc.swiftirc.net");
    expect(settings.irc_server_port).toBe(6666);
  });

  it("keeps the offline dev stack working on localhost", () => {
    for (const hostname of ["127.0.0.1", "localhost", "::1"]) {
      vi.stubGlobal("window", { location: { hostname } });
      expect(defaultSettings().ws_url).toBe(LOCAL_WS_URL);
      expect(defaultSettings().channel).toBe("#mysterychannel");
    }
  });

  it("migrates only the old saved defaults on a hosted page", () => {
    vi.stubGlobal("window", { location: { hostname: "mystery.lyricaltokarev.com" } });
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    stored.set(
      "mysteryonline-web-settings-v1",
      JSON.stringify({
        ws_url: LOCAL_WS_URL,
        channel: "##mysteryonlinetest",
        last_username: "Saved",
      }),
    );

    const settings = new SettingsStore().value;
    expect(settings.ws_url).toBe(DEFAULT_WS_URL);
    expect(settings.channel).toBe(DEFAULT_CHANNEL);
    expect(settings.last_username).toBe("Saved");
  });
});

describe("sprite transform settings", () => {
  it("defaults to identity, sharing on and remote adjustments on", () => {
    vi.stubGlobal("window", { location: { hostname: "example.com" } });
    const settings = defaultSettings();
    expect(settings.sprite_transforms).toEqual({});
    expect(settings.share_transform).toBe(true);
    expect(settings.show_remote_transforms).toBe(true);
    expect(getSpriteTransform(settings, "RedHerring")).toEqual({ x: 0, y: 0, scale: 1, rotation: 0 });
    expect(companionChannel(DEFAULT_CHANNEL)).toBe("#mysterychannel-web");
  });

  it("round-trips transforms and leaves other settings alone", () => {
    vi.stubGlobal("window", { location: { hostname: "example.com" } });
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });

    const store = new SettingsStore();
    store.set("sprite_transforms", {
      RedHerring: { x: 12, y: -8, scale: 0.75, rotation: 5.5 },
    });
    store.set("rpg_mode", true);
    store.set("share_transform", false);

    const loaded = new SettingsStore().value;
    expect(loaded.sprite_transforms).toEqual({
      RedHerring: { x: 12, y: -8, scale: 0.75, rotation: 5.5 },
    });
    expect(loaded.rpg_mode).toBe(true);
    expect(loaded.share_transform).toBe(false);
  });

  it("drops malformed transforms and clamps stored values", () => {
    vi.stubGlobal("window", { location: { hostname: "example.com" } });
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    stored.set(
      "mysteryonline-web-settings-v1",
      JSON.stringify({
        sprite_transforms: {
          MissingNumbers: { x: 1, y: 2 },
          Strings: { x: "1", y: 2, scale: 1, rotation: 0 },
          TooFar: { x: 9999, y: -9999, scale: 99, rotation: 999 },
          Fine: { x: -5, y: 6, scale: 0.5, rotation: -12 },
          Null: null,
        },
        share_transform: "yes",
        show_remote_transforms: 0,
      }),
    );

    const settings = new SettingsStore().value;
    expect(settings.sprite_transforms).toEqual({
      TooFar: { x: 800, y: -600, scale: 4, rotation: 180 },
      Fine: { x: -5, y: 6, scale: 0.5, rotation: -12 },
    });
    expect(settings.share_transform).toBe(true);
    expect(settings.show_remote_transforms).toBe(true);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHANNEL, DEFAULT_WS_URL, LOCAL_WS_URL, defaultSettings } from "../src/core/settings";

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
});

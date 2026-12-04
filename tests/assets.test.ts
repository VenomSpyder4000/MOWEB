import { afterEach, describe, expect, it } from "vitest";
import { assetBaseUrl, assetUrl, setAssetBase } from "../src/core/assets";

describe("asset host URLs", () => {
  afterEach(() => setAssetBase(null));

  it("defaults to the local /assets tree", () => {
    expect(assetBaseUrl()).toMatch(/\/assets\/$/);
    expect(assetUrl("manifest.json")).toMatch(/\/assets\/manifest\.json$/);
  });

  it("supports an absolute CDN or asset server base", () => {
    setAssetBase("https://cdn.example.com/mo/assets");
    expect(assetBaseUrl()).toBe("https://cdn.example.com/mo/assets/");
    expect(assetUrl("/characters/RedHerring/sprites-0.png")).toBe(
      "https://cdn.example.com/mo/assets/characters/RedHerring/sprites-0.png",
    );
  });

  it("supports a relative mirror base", () => {
    setAssetBase("./mirror/assets");
    expect(assetUrl("characters/RedHerring/avatar.png")).toBe(
      "./mirror/assets/characters/RedHerring/avatar.png",
    );
  });

  it("does not prefix absolute asset references", () => {
    setAssetBase("https://cdn.example.com/assets/");
    expect(assetUrl("https://other.example/avatar.png")).toBe("https://other.example/avatar.png");
    expect(assetUrl("//other.example/avatar.png")).toBe("//other.example/avatar.png");
    expect(assetUrl("data:image/png;base64,abc")).toBe("data:image/png;base64,abc");
  });
});

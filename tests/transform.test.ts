import { describe, expect, it } from "vitest";
import {
  clampTransform,
  identityTransform,
  isIdentityTransform,
  REMOTE_TRANSFORM_LIMITS,
  spriteTransformCss,
} from "../src/core/transform";

describe("sprite transforms", () => {
  it("keeps the exact legacy CSS when there is no transform", () => {
    expect(spriteTransformCss(identityTransform(), false)).toBe("translateX(-50%)");
    expect(spriteTransformCss(identityTransform(), true)).toBe("translateX(-50%) scaleX(-1)");
    expect(spriteTransformCss(undefined, false)).toBe("translateX(-50%)");
  });

  it("orders translation, rotation and scale with the flip innermost", () => {
    expect(spriteTransformCss({ x: 100, y: -40, scale: 0.5, rotation: 15 }, false)).toBe(
      "translate(100px, -40px) translateX(-50%) rotate(15deg) scale(0.5)",
    );
    expect(spriteTransformCss({ x: -12, y: 7, scale: 1.25, rotation: -5.5 }, true)).toBe(
      "translate(-12px, 7px) translateX(-50%) rotate(-5.5deg) scale(1.25) scaleX(-1)",
    );
  });

  it("clamps local transforms and substitutes identity for non-finite values", () => {
    expect(clampTransform({ x: 9999, y: -9999, scale: 900, rotation: 900 })).toEqual({
      x: 800,
      y: -600,
      scale: 4,
      rotation: 180,
    });
    expect(clampTransform({ x: Number.NaN, y: Infinity, scale: -Infinity, rotation: Number.NaN })).toEqual({
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
    });
  });

  it("uses tighter remote griefing limits", () => {
    expect(clampTransform({ x: 800, y: -600, scale: 4, rotation: 180 }, REMOTE_TRANSFORM_LIMITS)).toEqual({
      x: 500,
      y: -400,
      scale: 2.5,
      rotation: 180,
    });
  });

  it("recognises identity", () => {
    expect(isIdentityTransform(identityTransform())).toBe(true);
    expect(isIdentityTransform({ x: 0, y: 0, scale: 1, rotation: 0 })).toBe(true);
    expect(isIdentityTransform({ x: 1, y: 0, scale: 1, rotation: 0 })).toBe(false);
  });
});
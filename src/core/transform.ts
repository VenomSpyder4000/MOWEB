/** Sprite framing stored in stage units (the stage is always 800x600). */
export interface SpriteTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

export interface TransformLimits {
  x: number;
  y: number;
  scale: number;
  /**
   * Local edits allow the full range; remote transforms use a tighter set of
   * limits so one client cannot make another user's sprite cover the stage.
   */
  minScale?: number;
  rotation: number;
}

export const LOCAL_TRANSFORM_LIMITS: TransformLimits = {
  x: 800,
  y: 600,
  scale: 4,
  minScale: 0.1,
  rotation: 180,
};

export const REMOTE_TRANSFORM_LIMITS: TransformLimits = {
  x: 500,
  y: 400,
  scale: 2.5,
  minScale: 0.25,
  rotation: 180,
};

export function identityTransform(): SpriteTransform {
  return { x: 0, y: 0, scale: 1, rotation: 0 };
}

function finiteOr(value: unknown, fallback: number): number {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(number) ? number : fallback;
}

/** Clamp a transform, substituting identity values for non-finite fields. */
export function clampTransform(
  value: Partial<SpriteTransform> | null | undefined,
  limits: TransformLimits = LOCAL_TRANSFORM_LIMITS,
): SpriteTransform {
  const x = finiteOr(value?.x, 0);
  const y = finiteOr(value?.y, 0);
  const scale = finiteOr(value?.scale, 1);
  const rotation = finiteOr(value?.rotation, 0);
  return {
    x: Math.min(limits.x, Math.max(-limits.x, x)),
    y: Math.min(limits.y, Math.max(-limits.y, y)),
    scale: Math.min(limits.scale, Math.max(limits.minScale ?? 0.1, scale)),
    rotation: Math.min(limits.rotation, Math.max(-limits.rotation, rotation)),
  };
}

export function isIdentityTransform(value: SpriteTransform | null | undefined): boolean {
  return (
    !value ||
    (value.x === 0 && value.y === 0 && value.scale === 1 && value.rotation === 0)
  );
}

function cssNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/**
 * CSS transform for a sprite. With no transform this is byte-for-byte the
 * previous string, so users who never edit anything see no change.
 *
 * CSS applies the rightmost function first, so the flip happens around the
 * sprite itself before scale/rotation/position.
 */
export function spriteTransformCss(transform: SpriteTransform | null | undefined, flip: boolean): string {
  const current = transform && !isIdentityTransform(transform) ? clampTransform(transform) : null;
  if (!current) return `translateX(-50%)${flip ? " scaleX(-1)" : ""}`;
  return [
    `translate(${cssNumber(current.x)}px, ${cssNumber(current.y)}px)`,
    "translateX(-50%)",
    `rotate(${cssNumber(current.rotation)}deg)`,
    `scale(${cssNumber(current.scale)})`,
    flip ? "scaleX(-1)" : "",
  ]
    .filter(Boolean)
    .join(" ");
}
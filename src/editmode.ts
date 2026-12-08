import type { App, SceneModel } from "./app";
import { getSpriteTransform } from "./core/settings";
import {
  clampTransform,
  identityTransform,
  isIdentityTransform,
  spriteTransformCss,
  type SpriteTransform,
} from "./core/transform";

export interface EditSlot {
  slot: HTMLElement;
  sprite: HTMLElement;
  flip: boolean;
}

export interface EditModeHost {
  stage: HTMLElement;
  localSlot(): EditSlot | null;
  closeSettings(): void;
  toast(message: string, kind?: "info" | "error"): void;
}

type DragMode = "move" | "scale" | "rotate";

const STAGE_WIDTH = 800;
const STAGE_HEIGHT = 600;

function distance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Mouse/pen/touch editing for the local user's own sprite. Directly mutates the
 * live sprite for preview, and persists only through App's settings helpers.
 */
export class EditModeController {
  active = false;

  private character = "";
  private pending: SpriteTransform = identityTransform();
  private original: SpriteTransform = identityTransform();
  private drag: {
    mode: DragMode;
    pointerId: number;
    startX: number;
    startY: number;
    startTransform: SpriteTransform;
    startDistance: number;
    startAngle: number;
    target: HTMLElement;
  } | null = null;
  private liveTimer: number | null = null;
  private liveSent = "";
  private lastLiveAt = 0;
  private readonly overlay: HTMLElement;
  private readonly box: HTMLElement;
  private readonly toolbar: HTMLElement;
  private readonly readout: HTMLElement;

  constructor(
    private readonly app: App,
    private readonly host: EditModeHost,
  ) {
    this.overlay = document.getElementById("edit-overlay")!;
    this.box = document.getElementById("edit-box")!;
    this.toolbar = document.getElementById("edit-toolbar")!;
    this.readout = document.getElementById("edit-readout")!;
    this.bind();
  }

  private bind(): void {
    document.getElementById("edit-apply")?.addEventListener("click", () => this.apply());
    document.getElementById("edit-cancel")?.addEventListener("click", () => this.cancel());
    document.getElementById("edit-reset")?.addEventListener("click", () => this.reset());

    this.box.addEventListener("pointerdown", (event) => this.beginDrag(event, "move", this.box));
    for (const handle of this.box.querySelectorAll<HTMLElement>("[data-handle]")) {
      const mode = handle.dataset.handle === "rotate" ? "rotate" : "scale";
      handle.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
        this.beginDrag(event, mode, handle);
      });
    }
    this.box.addEventListener(
      "wheel",
      (event) => {
        if (!this.active) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.altKey) {
          const step = 5;
          this.setPending({
            ...this.pending,
            rotation: this.pending.rotation + (event.deltaY < 0 ? step : -step),
          });
        } else {
          const factor = event.deltaY < 0 ? 1.05 : 0.95;
          this.setPending({ ...this.pending, scale: this.pending.scale * factor });
        }
      },
      { passive: false },
    );
    this.toolbar.addEventListener("pointerdown", (event) => event.stopPropagation());
    document.addEventListener("keydown", this.onKeyDown, true);
  }

  async start(): Promise<boolean> {
    if (this.active) return true;
    const character = this.app.local?.character;
    if (!character) {
      this.host.toast("Choose a character and join the stage first.", "error");
      return false;
    }
    // The scene render is async and may still be in flight right after login.
    await this.app.rerenderScene();
    if (!this.host.localSlot()) {
      this.host.toast("Your character is not on the stage", "error");
      return false;
    }

    this.host.closeSettings();
    this.character = character;
    this.original = getSpriteTransform(this.app.settings, character);
    this.pending = { ...this.original };
    this.app.beginEditTransform(character, this.pending);
    this.active = true;
    this.overlay.hidden = false;
    this.overlay.tabIndex = -1;
    this.host.stage.classList.add("edit-active");
    this.liveSent = "";
    this.lastLiveAt = 0;
    this.host.stage.scrollIntoView({ block: "start", inline: "nearest" });
    this.sync();
    this.overlay.focus({ preventScroll: true });
    this.host.toast("Edit mode: drag to move, corners to resize, top handle to rotate.", "info");
    return true;
  }

  stop(discard = false): void {
    if (!this.active) return;
    this.clearLiveTimer();
    this.active = false;
    this.overlay.hidden = true;
    this.host.stage.classList.remove("edit-active");
    this.drag = null;
    this.app.clearEditTransform();
    if (discard) void this.app.rerenderScene();
  }

  sceneChanged(_model: SceneModel): void {
    if (!this.active) return;
    this.sync();
  }

  stageScaled(): void {
    if (this.active) this.sync();
  }

  /** Keep the overlay attached to the current local sprite after any scene render. */
  sync(): void {
    if (!this.active) return;
    const local = this.host.localSlot();
    if (!local) {
      this.overlay.hidden = true;
      return;
    }

    const character = this.app.local?.character;
    if (character && character !== this.character) {
      this.character = character;
      this.original = getSpriteTransform(this.app.settings, character);
      this.pending = { ...this.original };
      this.app.beginEditTransform(character, this.pending);
      this.applyToSprite(local);
    }

    this.overlay.hidden = false;
    this.copyBoxFromSprite(local);
    this.applyToSprite(local);
    this.updateReadout();
  }

  private copyBoxFromSprite(local: EditSlot): void {
    const style = window.getComputedStyle(local.sprite);
    this.box.style.left = style.left;
    this.box.style.bottom = style.bottom;
    this.box.style.width = style.width;
    this.box.style.height = style.height;
    this.box.style.transform = spriteTransformCss(this.pending, local.flip);
    this.box.style.transformOrigin = "50% 100%";
    const rotate = this.box.querySelector<HTMLElement>(".edit-rotate");
    if (rotate) {
      const height = Number.parseFloat(style.height) || 0;
      const boxTop = STAGE_HEIGHT - height * this.pending.scale + this.pending.y;
      // The stage clips anything outside its 800x600 box, so drop the handle
      // inside when a full-height sprite would push it past the top edge.
      rotate.style.top = boxTop > 44 ? "-34px" : "44px";
    }
  }

  private applyToSprite(local = this.host.localSlot()): void {
    if (!local) return;
    local.sprite.style.transform = spriteTransformCss(this.pending, local.flip);
  }

  private pivotScreen(): { x: number; y: number } {
    const local = this.host.localSlot();
    const stageRect = this.host.stage.getBoundingClientRect();
    const k = stageRect.width / STAGE_WIDTH;
    if (!local) return { x: stageRect.left, y: stageRect.top };
    const style = window.getComputedStyle(local.sprite);
    // .sprite is positioned at the slot anchor (25/50/75%) and shifted left by
    // half its own width. That shift makes the feet pivot sit exactly at the
    // slot anchor plus the stored offset.
    const anchorX = Number.parseFloat(style.left) || 0;
    const pivotX = anchorX + this.pending.x;
    const pivotY = STAGE_HEIGHT + this.pending.y;
    return {
      x: stageRect.left + pivotX * k,
      y: stageRect.top + pivotY * k,
    };
  }

  private beginDrag(event: PointerEvent, mode: DragMode, target: HTMLElement): void {
    if (!this.active) return;
    event.preventDefault();
    event.stopPropagation();
    this.overlay.focus({ preventScroll: true });
    const pivot = this.pivotScreen();
    this.drag = {
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTransform: { ...this.pending },
      startDistance: Math.max(1, distance(event.clientX, event.clientY, pivot.x, pivot.y)),
      startAngle: Math.atan2(event.clientY - pivot.y, event.clientX - pivot.x),
      target,
    };
    target.setPointerCapture(event.pointerId);
    target.addEventListener("pointermove", this.onPointerMove);
    target.addEventListener("pointerup", this.onPointerUp);
    target.addEventListener("pointercancel", this.onPointerUp);
  }

  private onPointerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    const stageRect = this.host.stage.getBoundingClientRect();
    const k = stageRect.width / STAGE_WIDTH;
    if (!k) return;

    if (drag.mode === "move") {
      this.setPending({
        ...drag.startTransform,
        x: drag.startTransform.x + (event.clientX - drag.startX) / k,
        y: drag.startTransform.y + (event.clientY - drag.startY) / k,
      });
      return;
    }

    const pivot = this.pivotScreen();
    if (drag.mode === "scale") {
      const current = Math.max(1, distance(event.clientX, event.clientY, pivot.x, pivot.y));
      this.setPending({
        ...drag.startTransform,
        scale: drag.startTransform.scale * (current / drag.startDistance),
      });
      return;
    }

    const angle = Math.atan2(event.clientY - pivot.y, event.clientX - pivot.x);
    let rotation = drag.startTransform.rotation + ((angle - drag.startAngle) * 180) / Math.PI;
    if (event.shiftKey) rotation = Math.round(rotation / 15) * 15;
    this.setPending({ ...drag.startTransform, rotation });
  };

  private onPointerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.target.releasePointerCapture?.(event.pointerId);
    drag.target.removeEventListener("pointermove", this.onPointerMove);
    drag.target.removeEventListener("pointerup", this.onPointerUp);
    drag.target.removeEventListener("pointercancel", this.onPointerUp);
    this.drag = null;
    this.queueLive();
  };

  private setPending(transform: SpriteTransform): void {
    this.pending = clampTransform(transform);
    this.app.setLiveTransform(this.character, this.pending);
    const local = this.host.localSlot();
    if (local) {
      this.applyToSprite(local);
      this.copyBoxFromSprite(local);
    }
    this.updateReadout();
    this.queueLive();
  }

  private updateReadout(): void {
    this.readout.textContent =
      `${Math.round(this.pending.x)}, ${Math.round(this.pending.y)} · ` +
      `${Math.round(this.pending.scale * 100)}% · ${Math.round(this.pending.rotation)}°`;
  }

  private queueLive(): void {
    if (this.liveTimer !== null) return;
    const now = performance.now();
    const wait = Math.max(0, 100 - (now - this.lastLiveAt));
    if (wait === 0) {
      this.sendLive();
      return;
    }
    this.liveTimer = window.setTimeout(() => {
      this.liveTimer = null;
      this.sendLive();
    }, wait);
  }

  private sendLive(): void {
    if (!this.active) return;
    const payload = `${this.pending.x},${this.pending.y},${this.pending.scale},${this.pending.rotation}`;
    if (payload === this.liveSent) return;
    this.liveSent = payload;
    this.lastLiveAt = performance.now();
    this.app.publishTransform(this.pending, this.character, true, isIdentityTransform(this.pending));
  }

  private clearLiveTimer(): void {
    if (this.liveTimer !== null) {
      window.clearTimeout(this.liveTimer);
      this.liveTimer = null;
    }
  }

  apply(): void {
    if (!this.active) return;
    this.clearLiveTimer();
    const character = this.character;
    const transform = { ...this.pending };
    this.finish();
    this.app.saveSpriteTransform(character, transform);
  }

  cancel(): void {
    if (!this.active) return;
    this.clearLiveTimer();
    const character = this.character;
    const restore = { ...this.original };
    this.finish();
    this.app.publishTransform(restore, character, false, isIdentityTransform(restore));
    void this.app.rerenderScene();
  }

  reset(): void {
    if (!this.active) return;
    this.clearLiveTimer();
    this.pending = identityTransform();
    this.app.resetSpriteTransform(this.character, true);
    const local = this.host.localSlot();
    if (local) {
      this.applyToSprite(local);
      this.copyBoxFromSprite(local);
    }
    this.updateReadout();
  }

  private finish(): void {
    this.active = false;
    this.overlay.hidden = true;
    this.host.stage.classList.remove("edit-active");
    this.drag = null;
    this.app.clearEditTransform();
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (target && target.closest("#edit-toolbar")) return;

    const step = event.shiftKey ? 10 : 1;
    const handle = (): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    switch (event.key) {
      case "Enter":
        handle();
        this.apply();
        return;
      case "Escape":
        handle();
        this.cancel();
        return;
      case "ArrowLeft":
        handle();
        this.setPending({ ...this.pending, x: this.pending.x - step });
        return;
      case "ArrowRight":
        handle();
        this.setPending({ ...this.pending, x: this.pending.x + step });
        return;
      case "ArrowUp":
        handle();
        this.setPending({ ...this.pending, y: this.pending.y - step });
        return;
      case "ArrowDown":
        handle();
        this.setPending({ ...this.pending, y: this.pending.y + step });
        return;
      case "+":
      case "=":
        handle();
        this.setPending({ ...this.pending, scale: this.pending.scale + step / 100 });
        return;
      case "-":
      case "_":
        handle();
        this.setPending({ ...this.pending, scale: this.pending.scale - step / 100 });
        return;
      case "[":
        handle();
        this.setPending({ ...this.pending, rotation: this.pending.rotation - (event.shiftKey ? 15 : 1) });
        return;
      case "]":
        handle();
        this.setPending({ ...this.pending, rotation: this.pending.rotation + (event.shiftKey ? 15 : 1) });
        return;
      default:
        return;
    }
  };
}
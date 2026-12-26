import type { LaneIndex } from '../types';

export interface InputCallbacks {
  onLanePress: (lane: LaneIndex) => void;
  onLaneRelease: (lane: LaneIndex) => void;
  onTogglePlay: () => void;
  onRestart: () => void;
  onEscape: () => void;
}

const ARROW_FALLBACK: Record<string, LaneIndex> = {
  ArrowLeft: 0,
  ArrowDown: 1,
  ArrowUp: 2,
  ArrowRight: 3,
  Digit1: 0,
  Digit2: 1,
  Digit3: 2,
  Digit4: 3,
};

export function formatKeyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowDown') return '↓';
  if (code === 'ArrowUp') return '↑';
  if (code === 'ArrowRight') return '→';
  if (code === 'Space') return '␣';
  return code;
}

export class InputManager {
  private bindings: [string, string, string, string];
  private callbacks: InputCallbacks;
  private activePointers = new Map<number, LaneIndex>();
  private keyMap = new Map<string, LaneIndex>();
  private isTypingTarget = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  };
  private rebindResolver: ((code: string) => void) | null = null;
  private enabled = true;
  private canvas: HTMLCanvasElement;
  private hitLaneFn: (clientX: number, clientY: number) => LaneIndex | null;

  constructor(
    canvas: HTMLCanvasElement,
    bindings: [string, string, string, string],
    hitLaneFn: (clientX: number, clientY: number) => LaneIndex | null,
    callbacks: InputCallbacks
  ) {
    this.canvas = canvas;
    this.bindings = [...bindings] as [string, string, string, string];
    this.hitLaneFn = hitLaneFn;
    this.callbacks = callbacks;
    this.rebuildKeyMap();
    this.attach();
  }

  setBindings(bindings: [string, string, string, string]): void {
    this.bindings = [...bindings] as [string, string, string, string];
    this.rebuildKeyMap();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  waitForNextKey(): Promise<string> {
    return new Promise((resolve) => {
      this.rebindResolver = resolve;
    });
  }

  private rebuildKeyMap(): void {
    this.keyMap.clear();
    for (const [code, lane] of Object.entries(ARROW_FALLBACK)) {
      this.keyMap.set(code, lane);
    }
    this.bindings.forEach((code, idx) => {
      this.keyMap.set(code, idx as LaneIndex);
    });
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.rebindResolver) {
      e.preventDefault();
      e.stopPropagation();
      const resolve = this.rebindResolver;
      this.rebindResolver = null;
      resolve(e.code);
      return;
    }

    if (this.isTypingTarget(e.target)) return;

    if (e.code === 'Escape') {
      this.callbacks.onEscape();
      return;
    }

    if (!this.enabled || e.repeat) return;

    if (e.code === 'Space') {
      e.preventDefault();
      this.callbacks.onTogglePlay();
      return;
    }

    if (e.code === 'KeyR') {
      e.preventDefault();
      this.callbacks.onRestart();
      return;
    }

    const lane = this.keyMap.get(e.code);
    if (lane !== undefined) {
      e.preventDefault();
      this.callbacks.onLanePress(lane);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const lane = this.keyMap.get(e.code);
    if (lane !== undefined) {
      this.callbacks.onLaneRelease(lane);
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    const lane = this.hitLaneFn(e.clientX, e.clientY);
    if (lane === null) return;
    this.activePointers.set(e.pointerId, lane);
    this.canvas.setPointerCapture?.(e.pointerId);
    this.callbacks.onLanePress(lane);
  };

  private handlePointerUp = (e: PointerEvent): void => {
    const lane = this.activePointers.get(e.pointerId);
    if (lane === undefined) return;
    this.activePointers.delete(e.pointerId);
    this.callbacks.onLaneRelease(lane);
  };

  private attach(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerUp);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerUp);
  }
}

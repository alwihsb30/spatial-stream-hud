const dirtyTrackers = new Set<SmartAutoFollow>();

/**
 * Unified frame-batched auto-follow scroller:
 * - Pins follow state strictly to explicit user scroll intent (wheel, scrollbar drag, touch, keyboard).
 * - Programmatic DOM writes, Pod height transitions, or row eviction NEVER falsely pause auto-follow.
 * - Batches at most 1 scrollTop write per RAF frame with all DOM reads executed before writes.
 */
export class SmartAutoFollow {
  private readonly el: HTMLElement;
  private readonly nearBottomPx: number;

  private following = true;
  private scrollbarDragActive = false;
  private lastUpIntentPerf = 0;
  private lastDownIntentPerf = 0;
  private lastKnownScrollTop = 0;
  private pendingAnchorEl: HTMLElement | null = null;
  private lastTouchY: number | null = null;

  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: () => void;
  private readonly onTouchStartBound: (e: TouchEvent) => void;
  private readonly onTouchMoveBound: (e: TouchEvent) => void;
  private readonly onTouchEndBound: () => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onScrollBound: () => void;

  constructor(el: HTMLElement, nearBottomPx = 28) {
    this.el = el;
    this.nearBottomPx = Math.max(28, nearBottomPx);

    this.onWheelBound = (e) => {
      if (e.deltaY < -0.5) {
        this.pause();
      } else if (e.deltaY > 0.5) {
        this.lastDownIntentPerf = performance.now();
      }
    };

    this.onPointerDownBound = (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea')) return;
      if (this.el.scrollHeight <= this.el.clientHeight + 2) return;
      const rect = this.el.getBoundingClientRect();
      const onScrollbar =
        e.clientX >= rect.left + this.el.clientLeft + this.el.clientWidth ||
        rect.right - e.clientX <= 14;
      if (onScrollbar) {
        this.scrollbarDragActive = true;
      }
    };

    this.onPointerUpBound = () => {
      if (!this.scrollbarDragActive) return;
      this.scrollbarDragActive = false;
      const dist = this.el.scrollHeight - this.el.clientHeight - this.el.scrollTop;
      if (dist <= this.nearBottomPx) {
        this.following = true;
        this.lastUpIntentPerf = 0;
      }
    };

    this.onTouchStartBound = (e) => {
      this.lastTouchY = e.touches[0]?.clientY ?? null;
    };

    this.onTouchMoveBound = (e) => {
      const y = e.touches[0]?.clientY;
      if (y === undefined) return;
      if (this.lastTouchY !== null) {
        if (y > this.lastTouchY + 3) {
          this.pause();
        } else if (y < this.lastTouchY - 3) {
          this.lastDownIntentPerf = performance.now();
        }
      }
      this.lastTouchY = y;
    };

    this.onTouchEndBound = () => {
      this.lastTouchY = null;
    };

    this.onKeyDownBound = (e) => {
      const activeEl = document.activeElement;
      const activeTag = activeEl?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
      if (!this.el.contains(activeEl) && !this.el.matches(':hover')) return;
      if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') {
        this.pause();
      } else if (e.key === 'End') {
        this.resume(true);
      } else if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
        this.lastDownIntentPerf = performance.now();
      }
    };

    this.onScrollBound = () => {
      const curTop = this.el.scrollTop;
      const now = performance.now();

      if (this.scrollbarDragActive && curTop < this.lastKnownScrollTop - 1.5) {
        this.pause();
      } else if (
        !this.following &&
        now - this.lastUpIntentPerf > 120 &&
        (this.scrollbarDragActive || now - this.lastDownIntentPerf < 650)
      ) {
        const dist = this.el.scrollHeight - this.el.clientHeight - curTop;
        if (dist <= this.nearBottomPx) {
          this.following = true;
        }
      }
      this.lastKnownScrollTop = curTop;
    };

    this.el.addEventListener('wheel', this.onWheelBound, { passive: true });
    this.el.addEventListener('pointerdown', this.onPointerDownBound, { passive: true });
    window.addEventListener('pointerup', this.onPointerUpBound, { passive: true });
    window.addEventListener('pointercancel', this.onPointerUpBound, { passive: true });
    this.el.addEventListener('touchstart', this.onTouchStartBound, { passive: true });
    this.el.addEventListener('touchmove', this.onTouchMoveBound, { passive: true });
    this.el.addEventListener('touchend', this.onTouchEndBound, { passive: true });
    this.el.addEventListener('touchcancel', this.onTouchEndBound, { passive: true });
    window.addEventListener('keydown', this.onKeyDownBound, { passive: true });
    this.el.addEventListener('scroll', this.onScrollBound, { passive: true });
  }

  public isFollowing(): boolean {
    return this.following && !this.scrollbarDragActive;
  }

  public scheduleScroll(anchorEl?: HTMLElement | null): void {
    if (!this.following || this.scrollbarDragActive) return;
    if (anchorEl !== undefined) {
      this.pendingAnchorEl = anchorEl;
    }
    dirtyTrackers.add(this);
  }

  public pause(): void {
    this.following = false;
    this.pendingAnchorEl = null;
    this.lastUpIntentPerf = performance.now();
    dirtyTrackers.delete(this);
  }

  public resume(scrollNow = false): void {
    this.following = true;
    this.lastUpIntentPerf = 0;
    this.pendingAnchorEl = null;
    if (scrollNow) {
      dirtyTrackers.add(this);
    }
  }

  public resetToTop(): void {
    this.following = false;
    this.pendingAnchorEl = null;
    this.lastUpIntentPerf = 0;
    dirtyTrackers.delete(this);
    this.el.scrollTop = 0;
    this.lastKnownScrollTop = 0;
  }

  public adjustForEvictedHeight(removedPx: number): void {
    if (this.following || removedPx <= 0) return;
    const nextTop = Math.max(0, this.el.scrollTop - removedPx);
    this.el.scrollTop = nextTop;
    this.lastKnownScrollTop = nextTop;
  }

  public readTargetMetrics(): {
    targetTop: number;
    curTop: number;
    needsMoreFrames: boolean;
  } | null {
    if (!this.following || this.scrollbarDragActive || !this.el.isConnected) return null;
    const clientHeight = this.el.clientHeight;
    if (clientHeight <= 0) return null;
    const scrollHeight = this.el.scrollHeight;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const curTop = this.el.scrollTop;

    let desiredTop = maxScroll;
    if (this.pendingAnchorEl && this.pendingAnchorEl.isConnected && this.el.contains(this.pendingAnchorEl)) {
      const elRect = this.el.getBoundingClientRect();
      const anchorRect = this.pendingAnchorEl.getBoundingClientRect();
      const anchorBottom = curTop + (anchorRect.bottom - elRect.top);
      desiredTop = Math.max(0, Math.min(maxScroll, anchorBottom - clientHeight + 36));
    } else {
      this.pendingAnchorEl = null;
    }

    const delta = desiredTop - curTop;
    if (Math.abs(delta) <= 0.75) {
      return null;
    }
    if (Math.abs(delta) > 32) {
      return {
        targetTop: curTop + delta * 0.42,
        curTop,
        needsMoreFrames: true
      };
    }
    return { targetTop: desiredTop, curTop, needsMoreFrames: false };
  }

  public applyProgrammaticScroll(targetTop: number): void {
    this.el.scrollTop = targetTop;
    this.lastKnownScrollTop = targetTop;
  }

  public destroy(): void {
    dirtyTrackers.delete(this);
    this.el.removeEventListener('wheel', this.onWheelBound);
    this.el.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    this.el.removeEventListener('touchstart', this.onTouchStartBound);
    this.el.removeEventListener('touchmove', this.onTouchMoveBound);
    this.el.removeEventListener('touchend', this.onTouchEndBound);
    this.el.removeEventListener('touchcancel', this.onTouchEndBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    this.el.removeEventListener('scroll', this.onScrollBound);
  }
}

/**
 * Flush all dirty SmartAutoFollow containers once per RAF frame in strict READ -> WRITE order.
 */
export function flushSmartScrollFrame(): void {
  if (dirtyTrackers.size === 0) return;
  const batch = Array.from(dirtyTrackers);
  dirtyTrackers.clear();

  const writes: Array<{ tracker: SmartAutoFollow; targetTop: number; needsMoreFrames: boolean }> = [];
  for (const tracker of batch) {
    const m = tracker.readTargetMetrics();
    if (m && Math.abs(m.curTop - m.targetTop) > 0.75) {
      writes.push({ tracker, targetTop: m.targetTop, needsMoreFrames: m.needsMoreFrames });
    }
  }

  for (const item of writes) {
    item.tracker.applyProgrammaticScroll(item.targetTop);
    if (item.needsMoreFrames) {
      dirtyTrackers.add(item.tracker);
    }
  }
}

const dirtyTrackers = new Set<SmartAutoFollow>();

/**
 * Unified frame-batched auto-follow scroller:
 * - Pauses automatically when user scrolls up via wheel, scrollbar pointerdown, or touchmove.
 * - Resumes when user scrolls back near the bottom or when a new turn begins.
 * - Batches at most 1 scrollTop write per RAF frame with all DOM reads executed before writes.
 */
export class SmartAutoFollow {
  private readonly el: HTMLElement;
  private readonly nearBottomPx: number;

  private following = true;
  private pointerHold = false;
  private lastUpIntentPerf = 0;
  private lastKnownScrollTop = 0;
  private lastProgrammaticTop = -1;
  private lastProgrammaticPerf = 0;
  private lastObservedScrollHeight = 0;
  private forceNextScroll = false;
  private lastTouchY: number | null = null;

  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: () => void;
  private readonly onTouchStartBound: (e: TouchEvent) => void;
  private readonly onTouchMoveBound: (e: TouchEvent) => void;
  private readonly onTouchEndBound: () => void;
  private readonly onScrollBound: () => void;

  constructor(el: HTMLElement, nearBottomPx = 28) {
    this.el = el;
    this.nearBottomPx = Math.max(28, nearBottomPx);

    this.onWheelBound = (e) => {
      if (e.deltaY < 0) {
        this.pause();
      }
    };

    this.onPointerDownBound = (e) => {
      this.pointerHold = true;
      const rect = this.el.getBoundingClientRect();
      if (this.el.clientWidth > 0 && e.clientX >= rect.left + this.el.clientWidth - 18) {
        this.pause();
      }
    };

    this.onPointerUpBound = () => {
      this.pointerHold = false;
    };

    this.onTouchStartBound = (e) => {
      this.lastTouchY = e.touches[0]?.clientY ?? null;
    };

    this.onTouchMoveBound = (e) => {
      const y = e.touches[0]?.clientY;
      if (y === undefined) return;
      if (this.lastTouchY !== null && y > this.lastTouchY + 2) {
        this.pause();
      }
      this.lastTouchY = y;
    };

    this.onTouchEndBound = () => {
      this.lastTouchY = null;
    };

    this.onScrollBound = () => {
      const curTop = this.el.scrollTop;
      const now = performance.now();
      const movedUp = curTop < this.lastKnownScrollTop - 0.5;
      const movedDown = curTop > this.lastKnownScrollTop + 0.5;

      if (
        !movedUp &&
        now - this.lastProgrammaticPerf < 48 &&
        Math.abs(curTop - this.lastProgrammaticTop) <= 1.5
      ) {
        this.lastKnownScrollTop = curTop;
        return;
      }

      if (movedUp && (!this.following || curTop < this.lastProgrammaticTop - 0.5 || now - this.lastProgrammaticPerf >= 48)) {
        this.pause();
      } else if (
        movedDown &&
        !this.pointerHold &&
        now - this.lastUpIntentPerf > 140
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
    this.el.addEventListener('scroll', this.onScrollBound, { passive: true });
  }

  public isFollowing(): boolean {
    return this.following && !this.pointerHold;
  }

  public scheduleScroll(): void {
    if (!this.following || this.pointerHold) return;
    dirtyTrackers.add(this);
  }

  public pause(): void {
    this.following = false;
    this.forceNextScroll = false;
    this.lastUpIntentPerf = performance.now();
    dirtyTrackers.delete(this);
  }

  public resume(scrollNow = false): void {
    this.following = true;
    this.lastUpIntentPerf = 0;
    this.lastObservedScrollHeight = 0;
    this.forceNextScroll = scrollNow;
    if (scrollNow) {
      dirtyTrackers.add(this);
    }
  }

  public resetToTop(): void {
    this.following = false;
    this.forceNextScroll = false;
    this.lastUpIntentPerf = 0;
    dirtyTrackers.delete(this);
    this.el.scrollTop = 0;
    this.lastKnownScrollTop = 0;
    this.lastProgrammaticTop = 0;
    this.lastObservedScrollHeight = this.el.scrollHeight;
    this.lastProgrammaticPerf = performance.now();
  }

  public readTargetMetrics(): { targetTop: number; curTop: number } | null {
    if (!this.following || this.pointerHold || !this.el.isConnected) return null;
    const scrollHeight = this.el.scrollHeight;
    if (scrollHeight < this.lastObservedScrollHeight) {
      this.lastObservedScrollHeight = scrollHeight;
    }
    const hasNewContent = scrollHeight > this.lastObservedScrollHeight + 0.5;
    if (!hasNewContent && !this.forceNextScroll) {
      return null;
    }
    this.forceNextScroll = false;
    this.lastObservedScrollHeight = scrollHeight;
    const maxScroll = Math.max(0, scrollHeight - this.el.clientHeight);
    const curTop = this.el.scrollTop;
    return { targetTop: maxScroll, curTop };
  }

  public applyProgrammaticScroll(targetTop: number): void {
    this.el.scrollTop = targetTop;
    this.lastKnownScrollTop = targetTop;
    this.lastProgrammaticTop = targetTop;
    this.lastProgrammaticPerf = performance.now();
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

  const writes: Array<{ tracker: SmartAutoFollow; targetTop: number }> = [];
  for (const tracker of batch) {
    const m = tracker.readTargetMetrics();
    if (m && Math.abs(m.curTop - m.targetTop) > 1) {
      writes.push({ tracker, targetTop: m.targetTop });
    }
  }

  for (const item of writes) {
    item.tracker.applyProgrammaticScroll(item.targetTop);
  }
}

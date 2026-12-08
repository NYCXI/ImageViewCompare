import React, { useCallback, useEffect, useRef, useState } from 'react';

export type DualSliderDragTarget = 'min' | 'max' | 'window' | 'pending-overlap';

export interface DualSliderDragState {
  target: DualSliderDragTarget;
  accumMin: number;
  accumMax: number;
}

function clamp(value: number, lo: number, hi: number): number {
  if (lo >= hi) return lo;
  return Math.min(Math.max(value, lo), hi);
}

/**
 * Pure incremental step transition for DualRangeSlider dragging.
 * Preserves continuous sub-integer accumulators across Shift 10x fine-tuning toggles
 * and keeps window width invariant when dragging the highlighted band.
 */
export function applyDualSliderDragStep(
  state: DualSliderDragState,
  deltaClientX: number,
  trackWidthPx: number,
  trackMin: number,
  trackMax: number,
  shiftKey: boolean,
  isFloat: boolean
): DualSliderDragState & { outMin: number; outMax: number } {
  const gain = shiftKey ? 0.1 : 1.0;
  const span = Math.max(trackMax - trackMin, isFloat ? 1e-12 : 1);
  const deltaVal = (deltaClientX / Math.max(trackWidthPx, 1)) * span * gain;

  let target = state.target;
  let accumMin = state.accumMin;
  let accumMax = state.accumMax;

  if (target === 'pending-overlap') {
    if (deltaClientX === 0) {
      const outMin = isFloat ? accumMin : clamp(Math.round(accumMin), 0, 65535);
      const outMax = isFloat
        ? Math.max(accumMin, accumMax)
        : clamp(Math.round(accumMax), outMin, 65535);
      return { target, accumMin, accumMax, outMin, outMax };
    }
    if (deltaClientX < 0) {
      target = accumMin > trackMin ? 'min' : 'max';
    } else {
      target = accumMax < trackMax ? 'max' : 'min';
    }
  }

  if (target === 'min') {
    accumMin = clamp(accumMin + deltaVal, trackMin, accumMax);
  } else if (target === 'max') {
    accumMax = clamp(accumMax + deltaVal, accumMin, trackMax);
  } else if (target === 'window') {
    const winWidth = Math.max(0, accumMax - accumMin);
    const maxStart = Math.max(trackMin, trackMax - winWidth);
    const shiftedMin = clamp(accumMin + deltaVal, trackMin, maxStart);
    accumMin = shiftedMin;
    accumMax = shiftedMin + winWidth;
  }

  if (isFloat) {
    const outMin = accumMin;
    const outMax = Math.max(accumMin, accumMax);
    return { target, accumMin, accumMax, outMin, outMax };
  }

  if (target === 'window') {
    const roundedWidth = clamp(Math.round(accumMax - accumMin), 0, 65535);
    const outMin = clamp(Math.round(accumMin), 0, 65535 - roundedWidth);
    const outMax = clamp(outMin + roundedWidth, outMin, 65535);
    return { target, accumMin, accumMax, outMin, outMax };
  }

  const outMin = clamp(Math.round(accumMin), 0, 65535);
  const outMax = clamp(Math.round(accumMax), outMin, 65535);
  return { target, accumMin, accumMax, outMin, outMax };
}

export interface DualRangeSliderProps {
  minValue: number;
  maxValue: number;
  trackMin: number;
  trackMax: number;
  isFloat: boolean;
  histogram: Float32Array;
  onChange: (nextMin: number, nextMax: number) => void;
}

interface DragSession {
  dragState: DualSliderDragState;
  lastClientX: number;
  trackMin: number;
  trackMax: number;
  trackWidthPx: number;
  histogram: Float32Array;
  lastEmittedMin: number;
  lastEmittedMax: number;
  pointerId: number;
}

interface ActiveDragUI {
  target: DualSliderDragTarget;
  shiftHeld: boolean;
  trackMin: number;
  trackMax: number;
  histogram: Float32Array;
}

export const DualRangeSlider: React.FC<DualRangeSliderProps> = ({
  minValue,
  maxValue,
  trackMin,
  trackMax,
  isFloat,
  histogram,
  onChange
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const isFloatRef = useRef(isFloat);
  isFloatRef.current = isFloat;

  const [activeDragUI, setActiveDragUI] = useState<ActiveDragUI | null>(null);

  const stopDrag = useCallback(() => {
    const session = sessionRef.current;
    if (session && trackRef.current) {
      try {
        if (trackRef.current.hasPointerCapture?.(session.pointerId)) {
          trackRef.current.releasePointerCapture(session.pointerId);
        }
      } catch {
        // Ignore pointer capture release errors if element detached
      }
    }
    sessionRef.current = null;
    if (cleanupListenersRef.current) {
      cleanupListenersRef.current();
      cleanupListenersRef.current = null;
    }
    setActiveDragUI(null);
  }, []);

  useEffect(() => {
    return () => {
      stopDrag();
    };
  }, [stopDrag]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const el = trackRef.current;
    if (!el) return;

    // Reset any stale session before starting a new drag
    stopDrag();

    const rect = el.getBoundingClientRect();
    const trackWidthPx = Math.max(rect.width, 1);
    const clickX = e.clientX - rect.left;
    const span = Math.max(trackMax - trackMin, isFloat ? 1e-12 : 1);

    const minPx = clamp((minValue - trackMin) / span, 0, 1) * trackWidthPx;
    const maxPx = clamp((maxValue - trackMin) / span, 0, 1) * trackWidthPx;

    let target: DualSliderDragTarget;
    let accumMin = minValue;
    let accumMax = maxValue;
    let emittedMin = minValue;
    let emittedMax = maxValue;

    const isOverlapped = Math.abs(maxPx - minPx) < 4;
    const midPx = (minPx + maxPx) / 2;

    if (isOverlapped && Math.abs(clickX - midPx) <= 10) {
      target = 'pending-overlap';
    } else if (!isOverlapped && maxPx - minPx >= 8 && clickX >= minPx + 3 && clickX <= maxPx - 3) {
      target = 'window';
    } else if (
      Math.abs(clickX - minPx) <= 8 &&
      Math.abs(clickX - minPx) <= Math.abs(clickX - maxPx)
    ) {
      target = 'min';
    } else if (Math.abs(clickX - maxPx) <= 8) {
      target = 'max';
    } else if (clickX < minPx) {
      const ratio = clamp(clickX / trackWidthPx, 0, 1);
      let jumpedMin = clamp(trackMin + ratio * span, trackMin, maxValue);
      if (!isFloat) {
        jumpedMin = clamp(Math.round(jumpedMin), 0, Math.min(65535, Math.round(maxValue)));
      }
      target = 'min';
      accumMin = jumpedMin;
      emittedMin = jumpedMin;
      if (jumpedMin !== minValue) {
        onChangeRef.current(jumpedMin, maxValue);
      }
    } else {
      const ratio = clamp(clickX / trackWidthPx, 0, 1);
      let jumpedMax = clamp(trackMin + ratio * span, minValue, trackMax);
      if (!isFloat) {
        jumpedMax = clamp(Math.round(jumpedMax), Math.max(0, Math.round(minValue)), 65535);
      }
      target = 'max';
      accumMax = jumpedMax;
      emittedMax = jumpedMax;
      if (jumpedMax !== maxValue) {
        onChangeRef.current(minValue, jumpedMax);
      }
    }

    const histSnapshot = new Float32Array(histogram);
    sessionRef.current = {
      dragState: { target, accumMin, accumMax },
      lastClientX: e.clientX,
      trackMin,
      trackMax,
      trackWidthPx,
      histogram: histSnapshot,
      lastEmittedMin: emittedMin,
      lastEmittedMax: emittedMax,
      pointerId: e.pointerId
    };

    setActiveDragUI({
      target,
      shiftHeld: e.shiftKey,
      trackMin,
      trackMax,
      histogram: histSnapshot
    });

    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      // Fallback to window listeners if pointer capture is unavailable
    }

    const onWindowPointerMove = (moveEvt: PointerEvent) => {
      const session = sessionRef.current;
      if (!session) return;

      const deltaX = moveEvt.clientX - session.lastClientX;
      session.lastClientX = moveEvt.clientX;

      const widthPx = trackRef.current
        ? Math.max(trackRef.current.getBoundingClientRect().width, 1)
        : session.trackWidthPx;

      const next = applyDualSliderDragStep(
        session.dragState,
        deltaX,
        widthPx,
        session.trackMin,
        session.trackMax,
        moveEvt.shiftKey,
        isFloatRef.current
      );

      session.dragState = {
        target: next.target,
        accumMin: next.accumMin,
        accumMax: next.accumMax
      };

      setActiveDragUI((prev) => {
        if (!prev) return prev;
        if (prev.target === next.target && prev.shiftHeld === moveEvt.shiftKey) {
          return prev;
        }
        return { ...prev, target: next.target, shiftHeld: moveEvt.shiftKey };
      });

      if (next.outMin !== session.lastEmittedMin || next.outMax !== session.lastEmittedMax) {
        session.lastEmittedMin = next.outMin;
        session.lastEmittedMax = next.outMax;
        onChangeRef.current(next.outMin, next.outMax);
      }
    };

    const onWindowPointerEnd = () => {
      stopDrag();
    };

    const onWindowKeyChange = (keyEvt: KeyboardEvent) => {
      if (keyEvt.key === 'Shift') {
        setActiveDragUI((prev) =>
          prev && prev.shiftHeld !== keyEvt.shiftKey
            ? { ...prev, shiftHeld: keyEvt.shiftKey }
            : prev
        );
      }
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerEnd);
    window.addEventListener('pointercancel', onWindowPointerEnd);
    window.addEventListener('keydown', onWindowKeyChange);
    window.addEventListener('keyup', onWindowKeyChange);

    cleanupListenersRef.current = () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);
      window.removeEventListener('keydown', onWindowKeyChange);
      window.removeEventListener('keyup', onWindowKeyChange);
    };
  };

  const displayTrackMin = activeDragUI ? activeDragUI.trackMin : trackMin;
  const displayTrackMax = activeDragUI ? activeDragUI.trackMax : trackMax;
  const displayHist = activeDragUI ? activeDragUI.histogram : histogram;

  const displaySpan = Math.max(displayTrackMax - displayTrackMin, isFloat ? 1e-12 : 1);
  const minPct = clamp((minValue - displayTrackMin) / displaySpan, 0, 1) * 100;
  const maxPct = clamp((maxValue - displayTrackMin) / displaySpan, 0, 1) * 100;
  const binCount = Math.max(displayHist.length, 1);

  const isDragging = activeDragUI !== null;
  const isMinActive = activeDragUI?.target === 'min';
  const isMaxActive = activeDragUI?.target === 'max';
  const isWindowActive = activeDragUI?.target === 'window';

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label="动态范围双游标直方图滑块"
      onPointerDown={handlePointerDown}
      title="拖动调窗，按住 Shift 10× 精细微调；拖动高亮区间整体平移窗位"
      className={`app-no-drag select-none touch-none relative h-6 w-[196px] sm:w-[220px] shrink-0 rounded-md ${
        isDragging ? 'cursor-grabbing' : 'cursor-pointer'
      }`}
    >
      {/* Inner clipped track: background slot, SVG histogram, dimmed outer masks, active window */}
      <div className="bg-[var(--muted)]/85 border border-[var(--border)] relative overflow-hidden w-full h-full rounded-md">
        {/* Embedded 64-bin SVG histogram */}
        <svg
          viewBox={`0 0 ${binCount} 100`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="absolute inset-0 w-full h-full text-[var(--foreground)]/20 pointer-events-none"
        >
          {Array.from({ length: binCount }, (_, idx) => {
            const rawVal = displayHist[idx] ?? 0;
            const norm = clamp(Number.isFinite(rawVal) ? rawVal : 0, 0, 1);
            if (norm <= 0) return null;
            const barHeight = Math.max(norm * 92, 3);
            return (
              <rect
                key={idx}
                x={idx + 0.08}
                y={100 - barHeight}
                width={0.84}
                height={barHeight}
                fill="currentColor"
              />
            );
          })}
        </svg>

        {/* Left dimmed mask outside [minPct, maxPct] */}
        {minPct > 0 && (
          <div
            aria-hidden="true"
            className="absolute inset-y-0 left-0 bg-[var(--foreground)]/[0.08] dark:bg-black/35 pointer-events-none"
            style={{ width: `${minPct}%` }}
          />
        )}

        {/* Right dimmed mask outside [minPct, maxPct] */}
        {maxPct < 100 && (
          <div
            aria-hidden="true"
            className="absolute inset-y-0 right-0 bg-[var(--foreground)]/[0.08] dark:bg-black/35 pointer-events-none"
            style={{ width: `${100 - maxPct}%` }}
          />
        )}

        {/* Highlighted active window band */}
        <div
          aria-hidden="true"
          className={`absolute inset-y-0 border-y transition-colors duration-75 ${
            isWindowActive
              ? 'cursor-grabbing border-[var(--ring)]'
              : 'cursor-grab border-[var(--ring)]/65 hover:border-[var(--ring)]'
          }`}
          style={{
            left: `${minPct}%`,
            width: `${Math.max(maxPct - minPct, 0)}%`,
            backgroundColor: isWindowActive
              ? 'color-mix(in oklab, var(--ring) 22%, transparent)'
              : 'color-mix(in oklab, var(--ring) 14%, transparent)'
          }}
        />
      </div>

      {/* Left thumb handle (outside overflow-hidden so edge values remain fully visible) */}
      <div
        aria-hidden="true"
        className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[9px] h-[18px] rounded-[4px] bg-[var(--island)] border shadow-xs flex items-center justify-center cursor-ew-resize transition-colors duration-75 z-10 ${
          isMinActive
            ? 'border-[var(--ring)] ring-1 ring-[var(--ring)]/35'
            : 'border-[var(--foreground)]/45 hover:border-[var(--foreground)]'
        }`}
        style={{ left: `${minPct}%` }}
      >
        <span className="w-px h-2.5 rounded-full bg-[var(--foreground)]/40 pointer-events-none" />
      </div>

      {/* Right thumb handle */}
      <div
        aria-hidden="true"
        className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[9px] h-[18px] rounded-[4px] bg-[var(--island)] border shadow-xs flex items-center justify-center cursor-ew-resize transition-colors duration-75 z-10 ${
          isMaxActive
            ? 'border-[var(--ring)] ring-1 ring-[var(--ring)]/35'
            : 'border-[var(--foreground)]/45 hover:border-[var(--foreground)]'
        }`}
        style={{ left: `${maxPct}%` }}
      >
        <span className="w-px h-2.5 rounded-full bg-[var(--foreground)]/40 pointer-events-none" />
      </div>

      {/* Subtle Shift 10x indicator while dragging with Shift held */}
      {isDragging && activeDragUI.shiftHeld && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[var(--popover)] border border-[var(--border-strong)] shadow-xs text-[10px] font-medium text-[var(--foreground)] tabular-nums whitespace-nowrap z-20"
        >
          10× 精调
        </div>
      )}
    </div>
  );
};

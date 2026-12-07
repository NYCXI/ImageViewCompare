import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Folder,
  FolderOpen,
  GripVertical,
  Pin,
  X
} from 'lucide-react';
import { DecodedImageFrame, Side } from '@shared/types';
import { sampleTypeLabel } from '@shared/constants';
import { WebGL2ImageRenderer } from '@renderer/engine/webglRenderer';
import { inspectPixelAtClientOffset } from '@renderer/engine/pixelInspector';
import {
  computeSyncedFrameTargets,
  getFrameSampleType,
  useAppStore
} from '@renderer/store/useAppStore';
import { AppLogoIcon } from '@renderer/components/AppLogoIcon';
import { Badge } from '@renderer/components/ui/Badge';
import { Button } from '@renderer/components/ui/Button';
import { FloatingPanel } from '@renderer/components/ui/FloatingPanel';

interface SlotOverlayBadgeProps {
  label: 'L' | 'R' | 'IMG';
  frame: DecodedImageFrame | null;
  filePath: string | null;
  loading: boolean;
  align?: 'left' | 'right';
}

const SLOT_DOT_CLASS: Record<SlotOverlayBadgeProps['label'], string> = {
  L: 'bg-sky-500',
  R: 'bg-emerald-500',
  IMG: 'bg-zinc-400'
};

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('button, input, select, textarea, a, [role="button"]'))
  );
}

const SlotOverlayBadge: React.FC<SlotOverlayBadgeProps> = ({
  label,
  frame,
  filePath,
  loading,
  align = 'left'
}) => {
  if (!frame && !filePath && !loading) return null;
  const fileName = frame?.fileName ?? (filePath ? filePath.split(/[\\/]/).pop() : '');

  return (
    <FloatingPanel
      className={`pointer-events-none px-2.5 py-1 rounded-full flex items-center gap-2 text-[11px] ${
        align === 'right' ? 'flex-row-reverse' : ''
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${SLOT_DOT_CLASS[label]}`} />
      <span className="font-semibold text-[var(--muted-foreground)]">{label}</span>
      {fileName && (
        <span className="truncate max-w-[200px] font-medium text-[var(--foreground)]">
          {fileName}
        </span>
      )}
      {frame && (
        <span className="text-[var(--muted-foreground)] tabular-nums">
          {frame.width}×{frame.height}
          {frame.isVideo && frame.videoCodec ? ` · ${frame.videoCodec.toUpperCase()}` : ''}
          {' · '}
          {sampleTypeLabel(getFrameSampleType(frame) ?? 'uint8')}
          {frame.isVideo &&
          typeof frame.videoFps === 'number' &&
          Number.isFinite(frame.videoFps) &&
          frame.videoFps > 0
            ? ` · ${
                Number.isInteger(frame.videoFps)
                  ? frame.videoFps
                  : frame.videoFps.toFixed(2).replace(/\.?0+$/, '')
              }fps`
            : ''}
          {frame.totalFrames > 1 ? ` · F${frame.frameIndex + 1}/${frame.totalFrames}` : ''}
        </span>
      )}
      {loading && <span className="text-amber-600 dark:text-amber-300">解码中...</span>}
    </FloatingPanel>
  );
};

export const ImageStage: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<WebGL2ImageRenderer | null>(null);
  const rafRef = useRef<number | null>(null);

  const isPanningRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragDepthRef = useRef(0);

  const [webglError, setWebglError] = useState<string | null>(null);
  const [dragState, setDragState] = useState<{
    active: boolean;
    targetSide: Side | null;
    multi: boolean;
  }>({ active: false, targetSide: null, multi: false });

  const viewMode = useAppStore((s) => s.viewMode);
  const compareLayout = useAppStore((s) => s.compareLayout);
  const curtainSplit = useAppStore((s) => s.curtainSplit);
  const interpolation = useAppStore((s) => s.interpolation);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const viewport = useAppStore((s) => s.viewport);
  const stageSize = useAppStore((s) => s.stageSize);
  const left = useAppStore((s) => s.left);
  const right = useAppStore((s) => s.right);
  const frameOffset = useAppStore((s) => s.frameOffset);
  const pinFrameOffset = useAppStore((s) => s.pinFrameOffset);
  const syncFrameCursor = useAppStore((s) => s.syncFrameCursor);
  const toastMessage = useAppStore((s) => s.toastMessage);

  const [offsetDraft, setOffsetDraft] = useState<string>(() => String(frameOffset));
  const editingOffsetRef = useRef(false);

  useEffect(() => {
    if (!editingOffsetRef.current) {
      setOffsetDraft(String(frameOffset));
    }
  }, [frameOffset]);

  const setStageSize = useAppStore((s) => s.setStageSize);
  const setCurtainSplit = useAppStore((s) => s.setCurtainSplit);
  const setFrameIndex = useAppStore((s) => s.setFrameIndex);
  const setSyncFrameCursor = useAppStore((s) => s.setSyncFrameCursor);
  const setFrameOffset = useAppStore((s) => s.setFrameOffset);
  const togglePinFrameOffset = useAppStore((s) => s.togglePinFrameOffset);
  const fitViewport = useAppStore((s) => s.fitViewport);
  const zoomAtPoint = useAppStore((s) => s.zoomAtPoint);
  const panBy = useAppStore((s) => s.panBy);
  const setHoverInspection = useAppStore((s) => s.setHoverInspection);
  const handleDroppedPaths = useAppStore((s) => s.handleDroppedPaths);
  const openFilesViaDialog = useAppStore((s) => s.openFilesViaDialog);
  const openFolderViaDialog = useAppStore((s) => s.openFolderViaDialog);
  const getPathForFile = useAppStore((s) => s.getPathForFile);
  const clearToast = useAppStore((s) => s.clearToast);

  const renderNow = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const renderer = rendererRef.current;
    if (!renderer) return;
    const s = useAppStore.getState();
    renderer.render({
      viewMode: s.viewMode,
      compareLayout: s.compareLayout,
      curtainSplit: s.curtainSplit,
      interpolation: s.interpolation,
      theme: s.resolvedTheme,
      left: {
        frame: s.left.frame,
        min: s.left.minMax.min,
        max: s.left.minMax.max
      },
      right: {
        frame: s.right.frame,
        min: s.right.minMax.min,
        max: s.right.minMax.max
      },
      viewport: s.viewport
    });
  }, []);

  const scheduleRender = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      renderNow();
    });
  }, [renderNow]);

  // Initialize persistent WebGL2ImageRenderer & ResizeObserver
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    try {
      const renderer = new WebGL2ImageRenderer(canvas);
      rendererRef.current = renderer;
      setWebglError(null);

      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const dpr = window.devicePixelRatio || 1;
        renderer.resize(rect.width, rect.height, dpr);
        setStageSize(rect.width, rect.height);
      }
      renderNow();

      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          if (width > 0 && height > 0) {
            const dpr = window.devicePixelRatio || 1;
            renderer.resize(width, height, dpr);
            setStageSize(width, height);
            // Render synchronously in the same frame before Chromium composites the resized buffer
            renderNow();
          }
        }
      });
      observer.observe(container);

      return () => {
        observer.disconnect();
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        renderer.dispose();
        rendererRef.current = null;
      };
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL2 初始化失败');
      return undefined;
    }
  }, [renderNow, setStageSize]);

  // Re-render WebGL canvas whenever render inputs change
  useEffect(() => {
    scheduleRender();
  }, [
    scheduleRender,
    viewMode,
    compareLayout,
    curtainSplit,
    interpolation,
    resolvedTheme,
    viewport,
    stageSize,
    left.frame,
    left.minMax,
    right.frame,
    right.minMax
  ]);

  // Non-passive wheel listener for cursor-centered zoom
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = container.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      const clampedDelta = Math.max(-150, Math.min(150, e.deltaY));
      const sensitivity = e.ctrlKey ? 0.012 : 0.0025;
      const factor = Math.exp(-clampedDelta * sensitivity);
      zoomAtPoint(factor, offsetX, offsetY);
    };

    container.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', onWheel);
    };
  }, [zoomAtPoint]);

  // Auto-dismiss toast messages
  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => {
      clearToast();
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [toastMessage, clearToast]);

  const updatePixelHover = useCallback(
    (clientX: number, clientY: number) => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const offsetX = clientX - rect.left;
      const offsetY = clientY - rect.top;

      const s = useAppStore.getState();
      const result = inspectPixelAtClientOffset({
        offsetX,
        offsetY,
        canvasWidth: rect.width,
        canvasHeight: rect.height,
        viewMode: s.viewMode,
        compareLayout: s.compareLayout,
        curtainSplit: s.curtainSplit,
        interpolation: s.interpolation,
        zoom: s.viewport.zoom,
        panX: s.viewport.panX,
        panY: s.viewport.panY,
        leftFrame: s.left.frame,
        rightFrame: s.right.frame
      });

      setHoverInspection(result, result ? { x: clientX, y: clientY } : null);
    },
    [setHoverInspection]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isInteractiveTarget(e.target)) return;
    isPanningRef.current = true;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isPanningRef.current) {
      const dx = e.clientX - lastPointerRef.current.x;
      const dy = e.clientY - lastPointerRef.current.y;
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      if (dx !== 0 || dy !== 0) {
        panBy(dx, dy);
      }
    }
    updatePixelHover(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isPanningRef.current) {
      isPanningRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handlePointerLeave = () => {
    if (!isPanningRef.current) {
      setHoverInspection(null, null);
    }
  };

  const handleCurtainHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;

    const onMove = (moveEvt: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0) {
        setCurtainSplit((moveEvt.clientX - rect.left) / rect.width);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const computeDragOverlayState = (e: React.DragEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const itemCount = e.dataTransfer.items?.length || e.dataTransfer.files?.length || 1;
    const multi = itemCount >= 2;
    const targetSide: Side =
      viewMode === 'compare' && !multi && e.clientX - rect.left >= rect.width / 2
        ? 'right'
        : 'left';
    setDragState({ active: true, targetSide, multi });
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    computeDragOverlayState(e);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    computeDragOverlayState(e);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragState({ active: false, targetSide: null, multi: false });
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;

    const container = containerRef.current;
    let targetSide: Side = 'left';
    if (container && viewMode === 'compare') {
      const rect = container.getBoundingClientRect();
      targetSide = e.clientX - rect.left >= rect.width / 2 ? 'right' : 'left';
    }

    setDragState({ active: false, targetSide: null, multi: false });

    const files = Array.from(e.dataTransfer.files);
    const paths = files.map((f) => getPathForFile(f)).filter((p) => Boolean(p));
    if (paths.length > 0) {
      void handleDroppedPaths(paths, targetSide);
    }
  };

  const isEmpty =
    viewMode === 'single'
      ? !left.frame && !left.rawError && !left.loading
      : !left.frame &&
        !right.frame &&
        !left.rawError &&
        !right.rawError &&
        !left.loading &&
        !right.loading;

  const leftMulti = Boolean(left.frame && left.frame.totalFrames > 1);
  const rightMulti = viewMode === 'compare' && Boolean(right.frame && right.frame.totalFrames > 1);

  const commitOffsetDraft = () => {
    editingOffsetRef.current = false;
    const trimmed = offsetDraft.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '+') {
      setOffsetDraft(String(frameOffset));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isFinite(parsed)) {
      void setFrameOffset(parsed);
      setOffsetDraft(String(parsed));
    } else {
      setOffsetDraft(String(frameOffset));
    }
  };

  const activePlayback = (() => {
    if (leftMulti && rightMulti && left.frame && right.frame) {
      const leftTotal = left.frame.totalFrames;
      const rightTotal = right.frame.totalFrames;
      const targets = computeSyncedFrameTargets(
        leftTotal,
        rightTotal,
        syncFrameCursor,
        frameOffset
      );
      const anyClamped = targets.leftClamped || targets.rightClamped;
      return {
        isSyncedCompare: true,
        badgeVariant: 'neutral' as const,
        badgeLabel: '同步帧',
        minSlider: targets.minCursor,
        maxSlider: targets.maxCursor,
        sliderValue: targets.clampedCursor,
        readout: `L ${targets.leftIndex + 1}/${leftTotal}${targets.leftClamped ? '*' : ''} · R ${targets.rightIndex + 1}/${rightTotal}${targets.rightClamped ? '*' : ''}`,
        readoutTitle: anyClamped
          ? '* 表示已到达该侧序列首/末帧边界并保持当前帧'
          : '当前左右两侧帧序号',
        hasTrailingBytes: Boolean(left.frame.hasTrailingBytes || right.frame.hasTrailingBytes),
        remainderBytes: left.frame.remainderBytes ?? right.frame.remainderBytes,
        onChangeFrame: (cursor: number) => void setSyncFrameCursor(cursor)
      };
    }
    if (leftMulti && left.frame) {
      return {
        isSyncedCompare: false,
        badgeVariant: viewMode === 'compare' ? ('left' as const) : null,
        badgeLabel: viewMode === 'compare' ? 'L' : null,
        minSlider: 0,
        maxSlider: Math.max(0, left.frame.totalFrames - 1),
        sliderValue: left.frame.frameIndex,
        readout: `Frame ${left.frame.frameIndex + 1} / ${left.frame.totalFrames}`,
        readoutTitle: undefined as string | undefined,
        hasTrailingBytes: Boolean(left.frame.hasTrailingBytes),
        remainderBytes: left.frame.remainderBytes,
        onChangeFrame: (idx: number) => void setFrameIndex('left', idx)
      };
    }
    if (rightMulti && right.frame) {
      return {
        isSyncedCompare: false,
        badgeVariant: 'right' as const,
        badgeLabel: 'R',
        minSlider: 0,
        maxSlider: Math.max(0, right.frame.totalFrames - 1),
        sliderValue: right.frame.frameIndex,
        readout: `Frame ${right.frame.frameIndex + 1} / ${right.frame.totalFrames}`,
        readoutTitle: undefined as string | undefined,
        hasTrailingBytes: Boolean(right.frame.hasTrailingBytes),
        remainderBytes: right.frame.remainderBytes,
        onChangeFrame: (idx: number) => void setFrameIndex('right', idx)
      };
    }
    return null;
  })();

  const hasAnyFrame =
    viewMode === 'single' ? Boolean(left.frame) : Boolean(left.frame || right.frame);

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onDoubleClick={(e) => {
        if (!isInteractiveTarget(e.target)) {
          fitViewport();
        }
      }}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 min-h-0 min-w-0 bg-[var(--stage-bg)] overflow-hidden stage-no-select cursor-crosshair"
    >
      <canvas
        ref={canvasRef}
        className={`block w-full h-full ${hasAnyFrame ? '' : 'invisible'}`}
      />

      {/* Side-by-side center divider & badges */}
      {viewMode === 'compare' && compareLayout === 'side-by-side' && (
        <>
          <div className="pointer-events-none absolute top-0 bottom-0 left-1/2 w-px bg-[var(--border-strong)]" />
          <div className="pointer-events-none absolute top-2.5 left-3 right-1/2 pr-3 flex justify-start">
            <SlotOverlayBadge
              label="L"
              frame={left.frame}
              filePath={left.filePath}
              loading={left.loading}
            />
          </div>
          <div className="pointer-events-none absolute top-2.5 left-1/2 pl-3 right-3 flex justify-start">
            <SlotOverlayBadge
              label="R"
              frame={right.frame}
              filePath={right.filePath}
              loading={right.loading}
            />
          </div>
        </>
      )}

      {/* Curtain split handle & badges */}
      {viewMode === 'compare' && compareLayout === 'curtain' && (
        <>
          <div className="pointer-events-none absolute top-2.5 left-3">
            <SlotOverlayBadge
              label="L"
              frame={left.frame}
              filePath={left.filePath}
              loading={left.loading}
            />
          </div>
          <div className="pointer-events-none absolute top-2.5 right-3">
            <SlotOverlayBadge
              label="R"
              frame={right.frame}
              filePath={right.filePath}
              loading={right.loading}
              align="right"
            />
          </div>

          <div
            style={{ left: `clamp(2px, ${curtainSplit * 100}%, calc(100% - 2px))` }}
            onPointerDown={handleCurtainHandlePointerDown}
            className="absolute top-0 bottom-0 -translate-x-1/2 w-6 flex items-center justify-center cursor-ew-resize group z-20"
            title="拖动调整卷帘分割线"
          >
            <div className="w-[1.5px] h-full bg-white/90 shadow-[0_0_0_0.5px_rgba(0,0,0,0.35)]" />
            <div className="absolute w-6 h-10 rounded-full bg-[var(--glass)] backdrop-blur-xl ring-1 ring-[var(--border-strong)] shadow-[var(--shadow-floating)] flex items-center justify-center text-[var(--foreground)] group-hover:scale-105 transition-transform">
              <GripVertical className="w-3.5 h-3.5" />
            </div>
          </div>
        </>
      )}

      {/* Single mode badge */}
      {viewMode === 'single' && (left.frame || left.loading) && (
        <div className="pointer-events-none absolute top-2.5 left-3">
          <SlotOverlayBadge
            label="IMG"
            frame={left.frame}
            filePath={left.filePath}
            loading={left.loading}
          />
        </div>
      )}

      {/* Floating multi-frame playback capsule */}
      {activePlayback && (
        <FloatingPanel
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-2xl sm:rounded-full flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs max-w-[calc(100%-24px)]"
        >
          {activePlayback.badgeLabel && activePlayback.badgeVariant && (
            <Badge variant={activePlayback.badgeVariant}>{activePlayback.badgeLabel}</Badge>
          )}

          <div className="flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => activePlayback.onChangeFrame(activePlayback.minSlider)}
              disabled={activePlayback.sliderValue <= activePlayback.minSlider}
              title="首帧"
            >
              <ChevronsLeft className="w-3.5 h-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => activePlayback.onChangeFrame(activePlayback.sliderValue - 1)}
              disabled={activePlayback.sliderValue <= activePlayback.minSlider}
              title="上一帧 (←)"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </Button>
          </div>

          <input
            type="range"
            min={activePlayback.minSlider}
            max={activePlayback.maxSlider}
            value={activePlayback.sliderValue}
            onChange={(e) => activePlayback.onChangeFrame(Number(e.target.value))}
            className="ivc-slider w-32 sm:w-44"
          />

          <div className="flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => activePlayback.onChangeFrame(activePlayback.sliderValue + 1)}
              disabled={activePlayback.sliderValue >= activePlayback.maxSlider}
              title="下一帧 (→)"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => activePlayback.onChangeFrame(activePlayback.maxSlider)}
              disabled={activePlayback.sliderValue >= activePlayback.maxSlider}
              title="末帧"
            >
              <ChevronsRight className="w-3.5 h-3.5" />
            </Button>
          </div>

          <span
            className="text-[var(--foreground)] tabular-nums text-[11px] font-medium whitespace-nowrap"
            title={activePlayback.readoutTitle}
          >
            {activePlayback.readout}
          </span>

          {activePlayback.isSyncedCompare && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="flex items-center gap-1 pl-2 ml-0.5 border-l border-[var(--border)]"
            >
              <span className="text-[11px] text-[var(--muted-foreground)] whitespace-nowrap">
                偏移
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => void setFrameOffset(frameOffset - 1)}
                title="偏移量减 1"
                className="h-5 w-5 px-0 text-[12px]"
              >
                -
              </Button>
              <input
                type="text"
                inputMode="numeric"
                aria-label="帧偏移量"
                title="帧偏移量 Δ (Right = Left + Δ)，输入整数后按 Enter 或失焦应用"
                value={offsetDraft}
                onFocus={() => {
                  editingOffsetRef.current = true;
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  if (/^[+-]?\d*$/.test(val)) {
                    setOffsetDraft(val);
                  }
                }}
                onBlur={commitOffsetDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitOffsetDraft();
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    editingOffsetRef.current = false;
                    setOffsetDraft(String(frameOffset));
                    e.currentTarget.blur();
                  }
                }}
                className="h-5 w-11 px-1 text-center rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
              />
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => void setFrameOffset(frameOffset + 1)}
                title="偏移量加 1"
                className="h-5 w-5 px-0 text-[12px]"
              >
                +
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={frameOffset === 0}
                onClick={() => void setFrameOffset(0)}
                title="重置偏移为 0"
                className="h-5 px-1.5 text-[11px] tabular-nums"
              >
                0
              </Button>
              <Button
                type="button"
                variant="capsule"
                size="icon-sm"
                active={pinFrameOffset}
                onClick={togglePinFrameOffset}
                title="切文件时保持偏移量"
                aria-label="切文件时保持偏移量"
                className="size-6"
              >
                <Pin className="w-3 h-3" />
              </Button>
            </div>
          )}

          {activePlayback.hasTrailingBytes && (
            <Badge
              variant="warning"
              title={`文件末尾存在 ${activePlayback.remainderBytes ?? 0} 字节非整帧余数，已自动忽略`}
            >
              余数 {activePlayback.remainderBytes ?? 0} B
            </Badge>
          )}
        </FloatingPanel>
      )}

      {/* Airy empty state welcome */}
      {isEmpty && !webglError && (
        <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none">
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="pointer-events-auto max-w-md w-full text-center space-y-4"
          >
            <AppLogoIcon className="w-16 h-16 mx-auto" />
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-[var(--foreground)]">
                打开或拖入图像开始查看
              </h2>
              <p className="text-xs text-[var(--muted-foreground)] leading-relaxed">
                支持拖入 PNG / JPEG / BMP / WebP / MP4 / MKV / MOV / WebM / RAW (.yuv .bin .raw) 或文件夹。
                同时拖入 2 个文件或目录将自动进入对比模式。
              </p>
            </div>
            <div className="flex items-center justify-center gap-2.5 pt-1">
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => void openFilesViaDialog('left')}
                className="rounded-full"
              >
                <FolderOpen className="w-4 h-4" />
                <span>打开图像</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => void openFolderViaDialog('left')}
                className="rounded-full"
              >
                <Folder className="w-4 h-4 text-amber-500 dark:text-amber-400" />
                <span>打开文件夹</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* WebGL2 error fallback */}
      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center p-6 bg-black/40 backdrop-blur-sm">
          <FloatingPanel className="max-w-md p-4 text-xs text-red-700 dark:text-red-300 ring-1 ring-red-500/30">
            WebGL2 渲染器初始化失败: {webglError}
          </FloatingPanel>
        </div>
      )}

      {/* Drag-and-drop overlay */}
      {dragState.active && (
        <div className="pointer-events-none absolute inset-0 z-30 flex">
          {viewMode === 'compare' && !dragState.multi ? (
            <>
              <div
                className={`flex-1 m-3 rounded-2xl border-2 border-dashed flex items-center justify-center transition-colors ${
                  dragState.targetSide === 'left'
                    ? 'border-[var(--ring)] bg-[var(--glass-subtle)]'
                    : 'border-[var(--border-strong)] bg-[var(--glass-subtle)]/50 opacity-60'
                }`}
              >
                <FloatingPanel
                  className={`px-4 py-2 rounded-full text-sm font-medium ${
                    dragState.targetSide === 'left'
                      ? 'ring-2 ring-[var(--ring)] text-[var(--foreground)]'
                      : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  松开加载到左图
                </FloatingPanel>
              </div>
              <div
                className={`flex-1 m-3 rounded-2xl border-2 border-dashed flex items-center justify-center transition-colors ${
                  dragState.targetSide === 'right'
                    ? 'border-[var(--ring)] bg-[var(--glass-subtle)]'
                    : 'border-[var(--border-strong)] bg-[var(--glass-subtle)]/50 opacity-60'
                }`}
              >
                <FloatingPanel
                  className={`px-4 py-2 rounded-full text-sm font-medium ${
                    dragState.targetSide === 'right'
                      ? 'ring-2 ring-[var(--ring)] text-[var(--foreground)]'
                      : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  松开加载到右图
                </FloatingPanel>
              </div>
            </>
          ) : (
            <div className="flex-1 m-3 rounded-2xl border-2 border-dashed border-[var(--ring)] bg-[var(--glass-subtle)] flex items-center justify-center">
              <FloatingPanel className="px-4 py-2 rounded-full ring-2 ring-[var(--ring)] text-sm font-medium text-[var(--foreground)]">
                {dragState.multi ? '松开分别加载到左图与右图' : '松开加载图像或目录'}
              </FloatingPanel>
            </div>
          )}
        </div>
      )}

      {/* Toast message */}
      {toastMessage && (
        <FloatingPanel
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className={`absolute bottom-3.5 right-3.5 z-40 max-w-sm flex items-center gap-2 px-3 py-2 text-xs ${
            toastMessage.type === 'error'
              ? 'ring-1 ring-red-500/35 text-red-700 dark:text-red-300'
              : toastMessage.type === 'warning'
                ? 'ring-1 ring-amber-500/35 text-amber-700 dark:text-amber-300'
                : 'text-[var(--foreground)]'
          }`}
        >
          <span className="flex-1">{toastMessage.text}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={clearToast}
            title="关闭提示"
          >
            <X className="w-3.5 h-3.5" />
          </Button>
        </FloatingPanel>
      )}
    </div>
  );
};

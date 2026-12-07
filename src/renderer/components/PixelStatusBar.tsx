import React from 'react';
import { computeTargetSize, SidePixelSample } from '@renderer/engine/pixelInspector';
import { useAppStore } from '@renderer/store/useAppStore';
import { FloatingPanel } from '@renderer/components/ui/FloatingPanel';

function formatNum(value: number): string {
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return 'NaN';
    return value > 0 ? '+Inf' : '-Inf';
  }
  if (value === 0) return '0';
  if (Number.isInteger(value) && Math.abs(value) < 1e6) {
    return String(value);
  }
  const abs = Math.abs(value);
  if (abs < 1e-4 || abs >= 1e6) {
    return value.toExponential(3);
  }
  return value.toFixed(4).replace(/\.?0+$/, '');
}

function formatSignedDelta(value: number): string {
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return 'NaN';
    return value > 0 ? '+Inf' : '-Inf';
  }
  if (value === 0) return '0';
  const formatted = formatNum(value);
  return value > 0 ? `+${formatted}` : formatted;
}

function formatChannelTuple(values: number[], channels: 1 | 3 | 4, luma: number): string {
  if (channels === 1 || values.length === 1) {
    return `Y=${formatNum(values[0] ?? luma)}`;
  }
  if (channels === 4 && values.length >= 4) {
    return `RGBA(${formatNum(values[0])},${formatNum(values[1])},${formatNum(values[2])},${formatNum(values[3])}) Y=${formatNum(luma)}`;
  }
  return `RGB(${formatNum(values[0] ?? 0)},${formatNum(values[1] ?? 0)},${formatNum(values[2] ?? 0)}) Y=${formatNum(luma)}`;
}

function formatSideSample(sample: SidePixelSample): string {
  const nativeText = formatChannelTuple(sample.nativeValues, sample.channels, sample.nativeLuma);
  if (sample.isUpscaled) {
    const alignedText = formatChannelTuple(
      sample.alignedValues,
      sample.channels,
      sample.alignedLuma
    );
    return `源(${sample.nativeCoord.x},${sample.nativeCoord.y})=${nativeText} · 插值=${alignedText}`;
  }
  return nativeText;
}

function formatDiffSummary(diffValues: number[], diffLuma: number | null): string {
  if (diffValues.length === 1) {
    return `ΔY=${formatSignedDelta(diffValues[0])}`;
  }
  const channels = diffValues.slice(0, 3).map(formatSignedDelta).join(',');
  const lumaPart = diffLuma !== null ? ` ΔY=${formatSignedDelta(diffLuma)}` : '';
  return `Δ(${channels})${lumaPart}`;
}

export const PixelStatusBar: React.FC = () => {
  const viewMode = useAppStore((s) => s.viewMode);
  const showFloatingHud = useAppStore((s) => s.showFloatingHud);
  const hoverInspection = useAppStore((s) => s.hoverInspection);
  const hoverClientPos = useAppStore((s) => s.hoverClientPos);
  const leftFrame = useAppStore((s) => s.left.frame);
  const rightFrame = useAppStore((s) => s.right.frame);

  const targetSize = computeTargetSize(viewMode, leftFrame, rightFrame);

  // Floating HUD positioning with viewport edge flipping
  let hudStyle: React.CSSProperties | undefined;
  if (showFloatingHud && hoverInspection && hoverClientPos) {
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const hudW = 290;
    const hudH = viewMode === 'compare' ? 118 : 72;
    const offset = 16;

    const flipX = hoverClientPos.x + offset + hudW > winW - 8;
    const flipY = hoverClientPos.y + offset + hudH > winH - 8;

    const leftPx = flipX
      ? Math.max(8, hoverClientPos.x - hudW - offset)
      : hoverClientPos.x + offset;
    const topPx = flipY
      ? Math.max(8, hoverClientPos.y - hudH - offset)
      : hoverClientPos.y + offset;

    hudStyle = { left: `${leftPx}px`, top: `${topPx}px` };
  }

  return (
    <>
      <footer className="h-7 shrink-0 bg-[var(--island)] border-t border-[var(--border)] px-3.5 flex items-center justify-between gap-4 text-[11px] text-[var(--muted-foreground)] tabular-nums select-none overflow-hidden">
        {hoverInspection ? (
          <div className="flex items-center gap-4 min-w-0 truncate">
            <span className="text-[var(--muted-foreground)] shrink-0">
              目标 ({hoverInspection.targetCoord.x}, {hoverInspection.targetCoord.y}) /{' '}
              {hoverInspection.targetSize.width}×{hoverInspection.targetSize.height}
            </span>

            {hoverInspection.left && (
              <span className="flex items-center gap-1.5 shrink-0">
                <span className="text-sky-600 dark:text-sky-400 font-semibold">
                  {viewMode === 'compare' ? 'L:' : '像素:'}
                </span>
                <span className="text-[var(--foreground)]">
                  {formatSideSample(hoverInspection.left)}
                </span>
              </span>
            )}

            {viewMode === 'compare' && hoverInspection.right && (
              <span className="flex items-center gap-1.5 shrink-0">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">R:</span>
                <span className="text-[var(--foreground)]">
                  {formatSideSample(hoverInspection.right)}
                </span>
              </span>
            )}

            {viewMode === 'compare' && hoverInspection.diffValues && (
              <span className="flex items-center gap-1.5 shrink-0 text-amber-600 dark:text-amber-400 font-medium">
                {formatDiffSummary(hoverInspection.diffValues, hoverInspection.diffLuma)}
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3 text-[var(--muted-foreground)] truncate">
            <span>移动鼠标查看像素值 · 滚轮缩放 · 拖拽平移 · 方向键切换帧/文件</span>
            {targetSize && (
              <span className="text-[var(--foreground)]/80">
                目标画布 {targetSize.width}×{targetSize.height}
              </span>
            )}
          </div>
        )}

        <div className="hidden md:flex items-center gap-2 text-[var(--muted-foreground)] shrink-0">
          <span>双击适应窗口</span>
        </div>
      </footer>

      {showFloatingHud && hoverInspection && hoverClientPos && hudStyle && (
        <FloatingPanel
          style={hudStyle}
          className="pointer-events-none fixed z-50 px-3 py-2 text-[11px] font-mono-nums space-y-1 max-w-[330px]"
        >
          <div className="flex items-center justify-between gap-3 text-[var(--muted-foreground)] border-b border-[var(--border)] pb-1">
            <span>
              ({hoverInspection.targetCoord.x}, {hoverInspection.targetCoord.y})
            </span>
            <span>
              {hoverInspection.targetSize.width}×{hoverInspection.targetSize.height}
            </span>
          </div>

          {hoverInspection.left && (
            <div className="flex items-start gap-1.5">
              <span className="text-sky-600 dark:text-sky-400 font-semibold shrink-0">
                {viewMode === 'compare' ? 'L' : 'V'}
              </span>
              <span className="text-[var(--foreground)] break-all">
                {formatSideSample(hoverInspection.left)}
              </span>
            </div>
          )}

          {viewMode === 'compare' && hoverInspection.right && (
            <div className="flex items-start gap-1.5">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                R
              </span>
              <span className="text-[var(--foreground)] break-all">
                {formatSideSample(hoverInspection.right)}
              </span>
            </div>
          )}

          {viewMode === 'compare' && hoverInspection.diffValues && (
            <div className="text-amber-600 dark:text-amber-400 font-medium pt-0.5 border-t border-[var(--border)]">
              {formatDiffSummary(hoverInspection.diffValues, hoverInspection.diffLuma)}
            </div>
          )}
        </FloatingPanel>
      )}
    </>
  );
};

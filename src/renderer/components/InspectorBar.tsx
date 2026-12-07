import React, { useEffect, useState } from 'react';
import { AlertTriangle, Link2, Link2Off, RotateCcw } from 'lucide-react';
import {
  Endianness,
  MinMaxScope,
  MinMaxWindow,
  RawBitDepth,
  RawParseConfig,
  Side,
  SliderCeiling
} from '@shared/types';
import { SLIDER_CEILING_PRESETS, isRawExtension } from '@shared/constants';
import {
  getEffectiveAutoBounds,
  getFileExtension,
  useAppStore
} from '@renderer/store/useAppStore';
import { Badge } from '@renderer/components/ui/Badge';
import { Button } from '@renderer/components/ui/Button';
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl';

interface SideRawEditorProps {
  side: Side;
  label: string;
  badgeVariant: 'neutral' | 'left' | 'right';
}

const RAW_BIT_DEPTH_OPTIONS = [
  { value: '8', label: '8b', title: '8-bit RAW' },
  { value: '16', label: '16b', title: '16-bit RAW' }
];

const RAW_ENDIAN_OPTIONS = [
  { value: 'le', label: 'LE', title: 'Little-Endian (低字节在前)' },
  { value: 'be', label: 'BE', title: 'Big-Endian (高字节在前)' }
];

const CEILING_OPTIONS = SLIDER_CEILING_PRESETS.map((preset) => ({
  value: String(preset.ceiling),
  label: preset.label,
  title: `滑块量程上限 ${preset.ceiling}`
}));

const MINMAX_SCOPE_OPTIONS: Array<{ value: MinMaxScope; label: string; title: string }> = [
  { value: 'frame', label: '逐帧极值', title: '按当前单帧像素极值归一化' },
  { value: 'sequence', label: '全局极值', title: '扫描整段多帧序列的全局最小/最大值归一化' }
];

const SideRawEditor: React.FC<SideRawEditorProps> = ({ side, label, badgeVariant }) => {
  const rawConfig = useAppStore((s) => s[side].rawConfig);
  const rawError = useAppStore((s) => s[side].rawError);
  const applyRawConfig = useAppStore((s) => s.applyRawConfig);

  const [widthInput, setWidthInput] = useState<string>(String(rawConfig.width));
  const [heightInput, setHeightInput] = useState<string>(String(rawConfig.height));

  useEffect(() => {
    setWidthInput(String(rawConfig.width));
    setHeightInput(String(rawConfig.height));
  }, [rawConfig.width, rawConfig.height]);

  const commitDimensions = (override?: Partial<RawParseConfig>) => {
    const parsedW = Number.parseInt(widthInput, 10);
    const parsedH = Number.parseInt(heightInput, 10);
    const nextConfig: RawParseConfig = {
      width: Number.isFinite(parsedW) && parsedW > 0 ? parsedW : rawConfig.width,
      height: Number.isFinite(parsedH) && parsedH > 0 ? parsedH : rawConfig.height,
      bitDepth: override?.bitDepth ?? rawConfig.bitDepth,
      endian: override?.endian ?? rawConfig.endian
    };
    void applyRawConfig(side, nextConfig);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant={badgeVariant}>{label}</Badge>

        <div className="flex items-center gap-1">
          <label className="text-[var(--muted-foreground)] text-[11px]">W</label>
          <input
            type="number"
            min={1}
            value={widthInput}
            onChange={(e) => setWidthInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
                commitDimensions();
              }
            }}
            className="no-spinner h-6 w-[64px] px-2 rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
          />
          <span className="text-[var(--muted-foreground)]">×</span>
          <label className="text-[var(--muted-foreground)] text-[11px]">H</label>
          <input
            type="number"
            min={1}
            value={heightInput}
            onChange={(e) => setHeightInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
                commitDimensions();
              }
            }}
            className="no-spinner h-6 w-[64px] px-2 rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
          />
        </div>

        <SegmentedControl
          size="xs"
          value={String(rawConfig.bitDepth)}
          onChange={(val) =>
            commitDimensions({ bitDepth: (val === '8' ? 8 : 16) as RawBitDepth })
          }
          options={RAW_BIT_DEPTH_OPTIONS}
        />

        <div
          className={rawConfig.bitDepth === 8 ? 'opacity-40 pointer-events-none' : undefined}
          title={
            rawConfig.bitDepth === 8
              ? '8-bit RAW 无需字节序'
              : '16-bit 字节序 (LE / BE)'
          }
        >
          <SegmentedControl
            size="xs"
            value={rawConfig.endian}
            onChange={(val) => commitDimensions({ endian: val as Endianness })}
            options={RAW_ENDIAN_OPTIONS}
          />
        </div>

        <Button type="button" variant="primary" size="xs" onClick={() => commitDimensions()}>
          应用
        </Button>
      </div>

      {rawError && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-500/10 ring-1 ring-amber-500/20 text-amber-700 dark:text-amber-300 px-2.5 py-1.5 text-[11px]">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            {rawError.message} (文件 {rawError.fileSize.toLocaleString()} B, 单帧需{' '}
            {rawError.expectedBytes.toLocaleString()} B)
          </span>
          {rawError.suggestedResolutions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 ml-1">
              <span className="opacity-80">建议尺寸:</span>
              {rawError.suggestedResolutions.map((s) => (
                <Button
                  key={`${s.width}x${s.height}-${s.bitDepth}`}
                  type="button"
                  variant="capsule"
                  size="xs"
                  onClick={() =>
                    void applyRawConfig(side, {
                      ...rawConfig,
                      width: s.width,
                      height: s.height,
                      bitDepth: s.bitDepth
                    })
                  }
                  className="tabular-nums"
                >
                  {s.width}×{s.height} {s.bitDepth}b
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface MinMaxSliderGroupProps {
  side: Side;
  label?: string;
  rangeLabel: string;
  minMax: MinMaxWindow;
  actualMin: number;
  actualMax: number;
}

const MinMaxSliderGroup: React.FC<MinMaxSliderGroupProps> = ({
  side,
  label,
  rangeLabel,
  minMax,
  actualMin,
  actualMax
}) => {
  const setMinMax = useAppStore((s) => s.setMinMax);
  const setSliderCeiling = useAppStore((s) => s.setSliderCeiling);
  const resetAutoMinMax = useAppStore((s) => s.resetAutoMinMax);

  const handleMinChange = (nextVal: number) => {
    const safeMin = Math.max(0, Math.min(nextVal, minMax.max));
    setMinMax(side, safeMin, minMax.max);
  };

  const handleMaxChange = (nextVal: number) => {
    const safeMax = Math.min(65535, Math.max(nextVal, minMax.min));
    setMinMax(side, minMax.min, safeMax);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {label && <span className="font-medium text-[var(--foreground)]">{label}</span>}

      <Badge variant={minMax.isManualLocked ? 'left' : 'neutral'}>
        {minMax.isManualLocked ? '锁定' : '自动'}
      </Badge>

      {/* Min slider & numeric input */}
      <div className="flex items-center gap-1.5">
        <span className="text-[var(--muted-foreground)] text-[11px]">Min</span>
        <input
          type="range"
          min={0}
          max={minMax.sliderCeiling}
          value={Math.min(minMax.min, minMax.sliderCeiling)}
          onChange={(e) => handleMinChange(Number(e.target.value))}
          className="ivc-slider w-20 sm:w-24"
        />
        <input
          type="number"
          min={0}
          max={65535}
          value={minMax.min}
          onChange={(e) => {
            const parsed = Number.parseInt(e.target.value, 10);
            if (Number.isFinite(parsed)) handleMinChange(parsed);
          }}
          className="no-spinner h-6 w-[66px] px-2 rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
        />
      </div>

      {/* Max slider & numeric input */}
      <div className="flex items-center gap-1.5">
        <span className="text-[var(--muted-foreground)] text-[11px]">Max</span>
        <input
          type="range"
          min={0}
          max={minMax.sliderCeiling}
          value={Math.min(minMax.max, minMax.sliderCeiling)}
          onChange={(e) => handleMaxChange(Number(e.target.value))}
          className="ivc-slider w-20 sm:w-24"
        />
        <input
          type="number"
          min={0}
          max={65535}
          value={minMax.max}
          onChange={(e) => {
            const parsed = Number.parseInt(e.target.value, 10);
            if (Number.isFinite(parsed)) handleMaxChange(parsed);
          }}
          className="no-spinner h-6 w-[66px] px-2 rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
        />
      </div>

      {/* Ceiling presets */}
      <SegmentedControl
        size="xs"
        value={String(minMax.sliderCeiling)}
        onChange={(val) => setSliderCeiling(side, Number(val) as SliderCeiling)}
        options={CEILING_OPTIONS}
      />

      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => resetAutoMinMax(side)}
        title={`重置为${rangeLabel}范围 [${actualMin}, ${actualMax}]`}
      >
        <RotateCcw className="w-3 h-3" />
        <span>Auto</span>
      </Button>

      <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums hidden xl:inline">
        {rangeLabel} [{actualMin}, {actualMax}]
      </span>
    </div>
  );
};

export const InspectorBar: React.FC = () => {
  const viewMode = useAppStore((s) => s.viewMode);
  const linkMinMax = useAppStore((s) => s.linkMinMax);
  const minMaxScope = useAppStore((s) => s.minMaxScope);
  const left = useAppStore((s) => s.left);
  const right = useAppStore((s) => s.right);
  const toggleLinkMinMax = useAppStore((s) => s.toggleLinkMinMax);
  const setMinMaxScope = useAppStore((s) => s.setMinMaxScope);

  const leftIsRaw =
    Boolean(left.filePath && isRawExtension(getFileExtension(left.filePath))) ||
    Boolean(left.rawError);
  const rightIsRaw =
    viewMode === 'compare' &&
    (Boolean(right.filePath && isRawExtension(getFileExtension(right.filePath))) ||
      Boolean(right.rawError));

  const left16 = left.frame?.bitDepth === 16;
  const right16 = viewMode === 'compare' && right.frame?.bitDepth === 16;

  if (!leftIsRaw && !rightIsRaw && !left16 && !right16) {
    return null;
  }

  const hasRawSection = leftIsRaw || rightIsRaw;
  const hasMinMaxSection = left16 || right16;
  const both16 = left16 && right16;
  const mixedCompare =
    viewMode === 'compare' && left16 !== right16 && Boolean(left.frame && right.frame);
  const hasMultiFrame16 =
    Boolean(left16 && left.frame && left.frame.totalFrames > 1) ||
    Boolean(right16 && right.frame && right.frame.totalFrames > 1);

  const scanningSlots = [
    left16 && left.frame && left.frame.totalFrames > 1 && left.globalMinMax.status === 'scanning'
      ? left.globalMinMax.progress
      : null,
    right16 && right.frame && right.frame.totalFrames > 1 && right.globalMinMax.status === 'scanning'
      ? right.globalMinMax.progress
      : null
  ].filter((p): p is number => p !== null);

  const isScanningGlobal = minMaxScope === 'sequence' && scanningSlots.length > 0;
  const scanProgress = isScanningGlobal
    ? scanningSlots.reduce((sum, p) => sum + p, 0) / scanningSlots.length
    : 0;
  const scanPercent = Math.round(scanProgress * 100);

  const leftBounds = getEffectiveAutoBounds(left, minMaxScope);
  const rightBounds = getEffectiveAutoBounds(right, minMaxScope);

  const leftRangeLabel =
    left.frame && left.frame.totalFrames > 1
      ? minMaxScope === 'sequence' && left.globalMinMax.status === 'ready'
        ? '全局'
        : '当前帧'
      : '实际';
  const rightRangeLabel =
    right.frame && right.frame.totalFrames > 1
      ? minMaxScope === 'sequence' && right.globalMinMax.status === 'ready'
        ? '全局'
        : '当前帧'
      : '实际';
  const linkedRangeLabel =
    (left.frame && left.frame.totalFrames > 1) || (right.frame && right.frame.totalFrames > 1)
      ? minMaxScope === 'sequence' &&
        (!left.frame || left.frame.totalFrames <= 1 || left.globalMinMax.status === 'ready') &&
        (!right.frame || right.frame.totalFrames <= 1 || right.globalMinMax.status === 'ready')
        ? '全局'
        : '当前帧'
      : '实际';

  return (
    <div className="shrink-0 bg-[var(--island)] border-b border-[var(--border)] px-3.5 py-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs select-none">
      {hasRawSection && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {leftIsRaw && (
            <SideRawEditor
              side="left"
              label={viewMode === 'compare' ? '左 RAW' : 'RAW'}
              badgeVariant={viewMode === 'compare' ? 'left' : 'neutral'}
            />
          )}
          {rightIsRaw && (
            <SideRawEditor side="right" label="右 RAW" badgeVariant="right" />
          )}
        </div>
      )}

      {hasRawSection && hasMinMaxSection && (
        <div className="h-4 w-px bg-[var(--border)] hidden xl:block" />
      )}

      {hasMinMaxSection && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[var(--muted-foreground)] font-medium">16-bit 映射</span>

            {hasMultiFrame16 && (
              <div className="flex items-center gap-1.5">
                <SegmentedControl
                  size="xs"
                  ariaLabel="极值统计范围"
                  value={minMaxScope}
                  onChange={setMinMaxScope}
                  options={MINMAX_SCOPE_OPTIONS}
                />

                {isScanningGlobal && (
                  <div
                    className="inline-flex items-center gap-2 h-6 px-2.5 rounded-full bg-[var(--muted)] ring-1 ring-[var(--border)] text-[11px] text-[var(--muted-foreground)] tabular-nums"
                    title="正在统计整段多帧序列的全局最小/最大值..."
                  >
                    <span>统计中</span>
                    <div className="w-16 h-1.5 rounded-full bg-[var(--foreground)]/12 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-100 ease-out"
                        style={{ width: `${Math.max(4, scanPercent)}%` }}
                      />
                    </div>
                    <span>{scanPercent}%</span>
                  </div>
                )}
              </div>
            )}

            {both16 && (
              <Button
                type="button"
                variant="capsule"
                size="xs"
                active={linkMinMax}
                onClick={toggleLinkMinMax}
                title="开启后左右 16-bit 图像共用同一动态范围窗口，便于直观对比亮度差异"
              >
                {linkMinMax ? <Link2 className="w-3 h-3" /> : <Link2Off className="w-3 h-3" />}
                <span>联动</span>
              </Button>
            )}

            {mixedCompare && <Badge variant="neutral">8-bit 原样显示</Badge>}
          </div>

          {both16 && linkMinMax && leftBounds && rightBounds ? (
            <MinMaxSliderGroup
              side="left"
              label="联动"
              rangeLabel={linkedRangeLabel}
              minMax={left.minMax}
              actualMin={Math.min(leftBounds.min, rightBounds.min)}
              actualMax={Math.max(leftBounds.max, rightBounds.max)}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {left16 && leftBounds && (
                <MinMaxSliderGroup
                  side="left"
                  label={viewMode === 'compare' ? '左图' : undefined}
                  rangeLabel={leftRangeLabel}
                  minMax={left.minMax}
                  actualMin={leftBounds.min}
                  actualMax={leftBounds.max}
                />
              )}
              {right16 && rightBounds && (
                <MinMaxSliderGroup
                  side="right"
                  label="右图"
                  rangeLabel={rightRangeLabel}
                  minMax={right.minMax}
                  actualMin={rightBounds.min}
                  actualMax={rightBounds.max}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

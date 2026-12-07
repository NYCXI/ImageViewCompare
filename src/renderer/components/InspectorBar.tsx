import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Link2, Link2Off, RotateCcw } from 'lucide-react';
import {
  Endianness,
  MinMaxScope,
  MinMaxWindow,
  RawParseConfig,
  SampleType,
  Side,
  SliderCeiling
} from '@shared/types';
import {
  SLIDER_CEILING_PRESETS,
  bitDepthForSampleType,
  isRawExtension,
  resolveSampleType,
  sampleTypeLabel
} from '@shared/constants';
import {
  getEffectiveAutoBounds,
  getFileExtension,
  getFrameSampleType,
  isDynamicRangeFrame,
  isFloatFrame,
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

const RAW_SAMPLE_TYPE_OPTIONS: Array<{ value: SampleType; label: string; title: string }> = [
  { value: 'uint8', label: '8b', title: '8-bit Unsigned Integer RAW' },
  { value: 'uint16', label: '16b', title: '16-bit Unsigned Integer RAW' },
  { value: 'float16', label: 'FP16', title: '16-bit IEEE 754 Half-Float RAW' },
  { value: 'float32', label: 'FP32', title: '32-bit IEEE 754 Float RAW' }
];

function buildRawConfig(
  width: number,
  height: number,
  sampleType: SampleType,
  endian: Endianness
): RawParseConfig {
  const bitDepth = bitDepthForSampleType(sampleType);
  if (sampleType === 'float16' || sampleType === 'float32') {
    return { width, height, bitDepth, endian, sampleType };
  }
  return { width, height, bitDepth, endian };
}

function formatRangeNum(value: number, isFloat: boolean): string {
  if (!isFloat) return String(value);
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return 'NaN';
    return value > 0 ? '+Inf' : '-Inf';
  }
  if (value === 0) return '0';
  if (Number.isInteger(value) && Math.abs(value) < 1e6) return String(value);
  const abs = Math.abs(value);
  if (abs < 1e-4 || abs >= 1e6) return value.toExponential(3);
  return value.toFixed(4).replace(/\.?0+$/, '');
}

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
  const currentSampleType = resolveSampleType(rawConfig);

  useEffect(() => {
    setWidthInput(String(rawConfig.width));
    setHeightInput(String(rawConfig.height));
  }, [rawConfig.width, rawConfig.height]);

  const commitDimensions = (override?: { sampleType?: SampleType; endian?: Endianness }) => {
    const parsedW = Number.parseInt(widthInput, 10);
    const parsedH = Number.parseInt(heightInput, 10);
    const nextWidth = Number.isFinite(parsedW) && parsedW > 0 ? parsedW : rawConfig.width;
    const nextHeight = Number.isFinite(parsedH) && parsedH > 0 ? parsedH : rawConfig.height;
    const nextSampleType = override?.sampleType ?? currentSampleType;
    const nextEndian = override?.endian ?? rawConfig.endian;
    void applyRawConfig(side, buildRawConfig(nextWidth, nextHeight, nextSampleType, nextEndian));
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
          value={currentSampleType}
          onChange={(val) => commitDimensions({ sampleType: val })}
          options={RAW_SAMPLE_TYPE_OPTIONS}
        />

        <div
          className={currentSampleType === 'uint8' ? 'opacity-40 pointer-events-none' : undefined}
          title={
            currentSampleType === 'uint8'
              ? '8-bit RAW 无需字节序'
              : `${sampleTypeLabel(currentSampleType)} 字节序 (LE / BE)`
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
              {rawError.suggestedResolutions.map((s) => {
                const suggestedSampleType: SampleType =
                  s.bitDepth === 32 ? 'float32' : s.bitDepth === 8 ? 'uint8' : 'uint16';
                return (
                  <Button
                    key={`${s.width}x${s.height}-${s.bitDepth}`}
                    type="button"
                    variant="capsule"
                    size="xs"
                    onClick={() =>
                      void applyRawConfig(
                        side,
                        buildRawConfig(s.width, s.height, suggestedSampleType, rawConfig.endian)
                      )
                    }
                    className="tabular-nums"
                  >
                    {s.width}×{s.height} {s.bitDepth === 32 ? 'FP32' : `${s.bitDepth}b`}
                  </Button>
                );
              })}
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
  isFloat: boolean;
}

const MinMaxSliderGroup: React.FC<MinMaxSliderGroupProps> = ({
  side,
  label,
  rangeLabel,
  minMax,
  actualMin,
  actualMax,
  isFloat
}) => {
  const setMinMax = useAppStore((s) => s.setMinMax);
  const setSliderCeiling = useAppStore((s) => s.setSliderCeiling);
  const resetAutoMinMax = useAppStore((s) => s.resetAutoMinMax);

  const [draftMin, setDraftMin] = useState<string>(() => formatRangeNum(minMax.min, isFloat));
  const [draftMax, setDraftMax] = useState<string>(() => formatRangeNum(minMax.max, isFloat));
  const editingMinRef = useRef(false);
  const editingMaxRef = useRef(false);

  useEffect(() => {
    if (!editingMinRef.current) {
      setDraftMin(formatRangeNum(minMax.min, isFloat));
    }
  }, [minMax.min, isFloat]);

  useEffect(() => {
    if (!editingMaxRef.current) {
      setDraftMax(formatRangeNum(minMax.max, isFloat));
    }
  }, [minMax.max, isFloat]);

  const handleMinChange = (nextVal: number) => {
    if (isFloat) {
      if (!Number.isFinite(nextVal)) return;
      setMinMax(side, Math.min(nextVal, minMax.max), minMax.max);
      return;
    }
    const safeMin = Math.max(0, Math.min(nextVal, minMax.max));
    setMinMax(side, safeMin, minMax.max);
  };

  const handleMaxChange = (nextVal: number) => {
    if (isFloat) {
      if (!Number.isFinite(nextVal)) return;
      setMinMax(side, minMax.min, Math.max(nextVal, minMax.min));
      return;
    }
    const safeMax = Math.min(65535, Math.max(nextVal, minMax.min));
    setMinMax(side, minMax.min, safeMax);
  };

  const commitFloatMin = () => {
    editingMinRef.current = false;
    const parsed = Number(draftMin.trim());
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(parsed, minMax.max);
      setMinMax(side, clamped, minMax.max);
      setDraftMin(formatRangeNum(clamped, true));
    } else {
      setDraftMin(formatRangeNum(minMax.min, true));
    }
  };

  const commitFloatMax = () => {
    editingMaxRef.current = false;
    const parsed = Number(draftMax.trim());
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(parsed, minMax.min);
      setMinMax(side, minMax.min, clamped);
      setDraftMax(formatRangeNum(clamped, true));
    } else {
      setDraftMax(formatRangeNum(minMax.max, true));
    }
  };

  const floatFloor = Math.min(actualMin, minMax.min);
  const floatCeilRaw = Math.max(actualMax, minMax.max);
  const floatCeil = floatCeilRaw > floatFloor ? floatCeilRaw : floatFloor + 1;
  const floatStep = Math.max((floatCeil - floatFloor) / 1000, 1e-6);

  const formattedActualMin = formatRangeNum(actualMin, isFloat);
  const formattedActualMax = formatRangeNum(actualMax, isFloat);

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
          min={isFloat ? floatFloor : 0}
          max={isFloat ? floatCeil : minMax.sliderCeiling}
          step={isFloat ? floatStep : 1}
          value={isFloat ? Math.min(Math.max(minMax.min, floatFloor), floatCeil) : Math.min(minMax.min, minMax.sliderCeiling)}
          onChange={(e) => handleMinChange(Number(e.target.value))}
          className="ivc-slider w-20 sm:w-24"
        />
        {isFloat ? (
          <input
            type="text"
            inputMode="decimal"
            value={draftMin}
            onFocus={() => {
              editingMinRef.current = true;
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setDraftMin(raw);
              const trimmed = raw.trim();
              if (
                trimmed !== '' &&
                trimmed !== '-' &&
                trimmed !== '+' &&
                !trimmed.endsWith('.') &&
                !/[eE][+-]?$/.test(trimmed)
              ) {
                const parsed = Number(trimmed);
                if (Number.isFinite(parsed) && parsed <= minMax.max) {
                  setMinMax(side, parsed, minMax.max);
                }
              }
            }}
            onBlur={commitFloatMin}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitFloatMin();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                editingMinRef.current = false;
                setDraftMin(formatRangeNum(minMax.min, true));
                e.currentTarget.blur();
              }
            }}
            className="h-6 w-[74px] px-2 rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
          />
        ) : (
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
        )}
      </div>

      {/* Max slider & numeric input */}
      <div className="flex items-center gap-1.5">
        <span className="text-[var(--muted-foreground)] text-[11px]">Max</span>
        <input
          type="range"
          min={isFloat ? floatFloor : 0}
          max={isFloat ? floatCeil : minMax.sliderCeiling}
          step={isFloat ? floatStep : 1}
          value={isFloat ? Math.min(Math.max(minMax.max, floatFloor), floatCeil) : Math.min(minMax.max, minMax.sliderCeiling)}
          onChange={(e) => handleMaxChange(Number(e.target.value))}
          className="ivc-slider w-20 sm:w-24"
        />
        {isFloat ? (
          <input
            type="text"
            inputMode="decimal"
            value={draftMax}
            onFocus={() => {
              editingMaxRef.current = true;
            }}
            onChange={(e) => {
              const raw = e.target.value;
              setDraftMax(raw);
              const trimmed = raw.trim();
              if (
                trimmed !== '' &&
                trimmed !== '-' &&
                trimmed !== '+' &&
                !trimmed.endsWith('.') &&
                !/[eE][+-]?$/.test(trimmed)
              ) {
                const parsed = Number(trimmed);
                if (Number.isFinite(parsed) && parsed >= minMax.min) {
                  setMinMax(side, minMax.min, parsed);
                }
              }
            }}
            onBlur={commitFloatMax}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitFloatMax();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                editingMaxRef.current = false;
                setDraftMax(formatRangeNum(minMax.max, true));
                e.currentTarget.blur();
              }
            }}
            className="h-6 w-[74px] px-2 rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
          />
        ) : (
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
        )}
      </div>

      {/* Ceiling presets or float quick presets */}
      {isFloat ? (
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="capsule"
            size="xs"
            active={minMax.min === 0 && minMax.max === 1}
            onClick={() => setMinMax(side, 0, 1)}
            title="快速预设范围 [0, 1]"
          >
            [0, 1]
          </Button>
          <Button
            type="button"
            variant="capsule"
            size="xs"
            active={minMax.min === -1 && minMax.max === 1}
            onClick={() => setMinMax(side, -1, 1)}
            title="快速预设范围 [-1, 1]"
          >
            [-1, 1]
          </Button>
        </div>
      ) : (
        <SegmentedControl
          size="xs"
          value={String(minMax.sliderCeiling)}
          onChange={(val) => setSliderCeiling(side, Number(val) as SliderCeiling)}
          options={CEILING_OPTIONS}
        />
      )}

      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => resetAutoMinMax(side)}
        title={`重置为${rangeLabel}范围 [${formattedActualMin}, ${formattedActualMax}]`}
      >
        <RotateCcw className="w-3 h-3" />
        <span>Auto</span>
      </Button>

      <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums hidden xl:inline">
        {rangeLabel} [{formattedActualMin}, {formattedActualMax}]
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

  const leftDynamic = isDynamicRangeFrame(left.frame);
  const rightDynamic = viewMode === 'compare' && isDynamicRangeFrame(right.frame);

  if (!leftIsRaw && !rightIsRaw && !leftDynamic && !rightDynamic) {
    return null;
  }

  const leftFloat = isFloatFrame(left.frame);
  const rightFloat = viewMode === 'compare' && isFloatFrame(right.frame);
  const leftUint16 = getFrameSampleType(left.frame) === 'uint16';
  const rightUint16 = viewMode === 'compare' && getFrameSampleType(right.frame) === 'uint16';

  const hasRawSection = leftIsRaw || rightIsRaw;
  const hasMinMaxSection = leftDynamic || rightDynamic;
  const bothLinkable = (leftUint16 && rightUint16) || (leftFloat && rightFloat);
  const has8BitComparePartner =
    viewMode === 'compare' &&
    Boolean(left.frame && right.frame) &&
    ((leftDynamic && !rightDynamic) || (!leftDynamic && rightDynamic));
  const mixedDynamicTypes =
    viewMode === 'compare' &&
    Boolean(left.frame && right.frame) &&
    ((leftUint16 && rightFloat) || (leftFloat && rightUint16));

  const anyFloat = leftFloat || rightFloat;
  const anyUint16 = leftUint16 || rightUint16;
  const mappingHeaderLabel =
    anyFloat && anyUint16 ? '动态范围映射' : anyFloat ? '浮点映射' : '16-bit 映射';

  const hasMultiFrameDynamic =
    Boolean(
      leftDynamic && left.frame && !left.frame.isVideo && left.frame.totalFrames > 1
    ) ||
    Boolean(
      rightDynamic && right.frame && !right.frame.isVideo && right.frame.totalFrames > 1
    );

  const scanningSlots = [
    leftDynamic &&
    left.frame &&
    !left.frame.isVideo &&
    left.frame.totalFrames > 1 &&
    left.globalMinMax.status === 'scanning'
      ? left.globalMinMax.progress
      : null,
    rightDynamic &&
    right.frame &&
    !right.frame.isVideo &&
    right.frame.totalFrames > 1 &&
    right.globalMinMax.status === 'scanning'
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
            <span className="text-[var(--muted-foreground)] font-medium">{mappingHeaderLabel}</span>

            {hasMultiFrameDynamic && (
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

            {bothLinkable && (
              <Button
                type="button"
                variant="capsule"
                size="xs"
                active={linkMinMax}
                onClick={toggleLinkMinMax}
                title={
                  leftFloat
                    ? '开启后左右浮点图像共用同一动态范围窗口，便于直观对比亮度差异'
                    : '开启后左右 16-bit 图像共用同一动态范围窗口，便于直观对比亮度差异'
                }
              >
                {linkMinMax ? <Link2 className="w-3 h-3" /> : <Link2Off className="w-3 h-3" />}
                <span>联动</span>
              </Button>
            )}

            {has8BitComparePartner && <Badge variant="neutral">8-bit 原样显示</Badge>}
            {mixedDynamicTypes && <Badge variant="neutral">独立映射</Badge>}
          </div>

          {bothLinkable && linkMinMax && leftBounds && rightBounds ? (
            <MinMaxSliderGroup
              side="left"
              label="联动"
              rangeLabel={linkedRangeLabel}
              minMax={left.minMax}
              actualMin={Math.min(leftBounds.min, rightBounds.min)}
              actualMax={Math.max(leftBounds.max, rightBounds.max)}
              isFloat={leftFloat}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {leftDynamic && leftBounds && (
                <MinMaxSliderGroup
                  side="left"
                  label={viewMode === 'compare' ? '左图' : undefined}
                  rangeLabel={leftRangeLabel}
                  minMax={left.minMax}
                  actualMin={leftBounds.min}
                  actualMax={leftBounds.max}
                  isFloat={leftFloat}
                />
              )}
              {rightDynamic && rightBounds && (
                <MinMaxSliderGroup
                  side="right"
                  label="右图"
                  rangeLabel={rightRangeLabel}
                  minMax={right.minMax}
                  actualMin={rightBounds.min}
                  actualMax={rightBounds.max}
                  isFloat={rightFloat}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

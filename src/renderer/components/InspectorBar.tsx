import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Link2, Link2Off, RotateCcw } from 'lucide-react';
import {
  DecodedImageFrame,
  Endianness,
  MinMaxScope,
  MinMaxWindow,
  RawParseConfig,
  SampleType,
  Side,
  SliderCeiling,
  SliderRangeMode
} from '@shared/types';
import {
  SLIDER_CEILING_PRESETS,
  bitDepthForSampleType,
  isRawExtension,
  resolveSampleType,
  sampleTypeLabel
} from '@shared/constants';
import {
  clampPercentileValue,
  computeAdaptiveTrackBounds,
  computeTrackHistogram,
  computeWheelStep
} from '@renderer/engine/histogram';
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
import { DualRangeSlider } from '@renderer/components/DualRangeSlider';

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

const UINT16_RANGE_OPTIONS: Array<{ value: string; label: string; title: string }> = [
  {
    value: 'fit',
    label: '自适应',
    title: '按图像有效像素分布自适应聚焦轨道（含 10% 余量）'
  },
  ...CEILING_OPTIONS
];

function isIncompleteNumericDraft(trimmed: string, allowFloat: boolean): boolean {
  if (trimmed === '') return true;
  if (!allowFloat) {
    return !/^\d+$/.test(trimmed);
  }
  return (
    trimmed === '-' ||
    trimmed === '+' ||
    trimmed.endsWith('.') ||
    /[eE][+-]?$/.test(trimmed)
  );
}

function useNonPassiveWheel(
  ref: React.RefObject<HTMLInputElement | null>,
  onWheelStep: (dir: 1 | -1, shiftKey: boolean) => void
): void {
  const handlerRef = useRef(onWheelStep);
  handlerRef.current = onWheelStep;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const listener = (e: WheelEvent) => {
      const rawDelta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (rawDelta === 0) return;
      e.preventDefault();
      e.stopPropagation();
      handlerRef.current(rawDelta < 0 ? 1 : -1, e.shiftKey);
    };
    el.addEventListener('wheel', listener, { passive: false });
    return () => {
      el.removeEventListener('wheel', listener);
    };
  }, [ref]);
}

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
            className="app-no-drag no-spinner h-6 w-[64px] px-2 rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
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
            className="app-no-drag no-spinner h-6 w-[64px] px-2 rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]"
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
  framesForHistogram: ReadonlyArray<DecodedImageFrame | null | undefined>;
  sliderRangeMode: SliderRangeMode;
  fitAnchorBounds: { min: number; max: number } | null;
}

const MinMaxSliderGroup: React.FC<MinMaxSliderGroupProps> = ({
  side,
  label,
  rangeLabel,
  minMax,
  actualMin,
  actualMax,
  isFloat,
  framesForHistogram,
  sliderRangeMode,
  fitAnchorBounds
}) => {
  const percentileClip = useAppStore((s) => s.percentileClip);
  const setMinMax = useAppStore((s) => s.setMinMax);
  const setSliderRangeMode = useAppStore((s) => s.setSliderRangeMode);
  const applyPercentileMinMax = useAppStore((s) => s.applyPercentileMinMax);
  const resetAutoMinMax = useAppStore((s) => s.resetAutoMinMax);

  const [draftMin, setDraftMin] = useState<string>(() => formatRangeNum(minMax.min, isFloat));
  const [draftMax, setDraftMax] = useState<string>(() => formatRangeNum(minMax.max, isFloat));
  const [draftPct, setDraftPct] = useState<string>(() => String(percentileClip));
  const editingMinRef = useRef(false);
  const editingMaxRef = useRef(false);
  const editingPctRef = useRef(false);

  const minInputRef = useRef<HTMLInputElement | null>(null);
  const maxInputRef = useRef<HTMLInputElement | null>(null);
  const pctInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    if (!editingPctRef.current) {
      setDraftPct(String(percentileClip));
    }
  }, [percentileClip]);

  const anchorMin = fitAnchorBounds?.min ?? actualMin;
  const anchorMax = fitAnchorBounds?.max ?? actualMax;

  const { min: trackMin, max: trackMax } = useMemo(() => {
    if (isFloat || sliderRangeMode === 'fit') {
      return computeAdaptiveTrackBounds(
        { min: anchorMin, max: anchorMax },
        { min: minMax.min, max: minMax.max },
        isFloat
      );
    }
    return { min: 0, max: minMax.sliderCeiling };
  }, [isFloat, sliderRangeMode, anchorMin, anchorMax, minMax.min, minMax.max, minMax.sliderCeiling]);

  const histogram = useMemo(
    () => computeTrackHistogram(framesForHistogram, trackMin, trackMax, 64),
    [framesForHistogram, trackMin, trackMax]
  );

  const commitMin = () => {
    editingMinRef.current = false;
    const trimmed = draftMin.trim();
    const parsed = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(parsed)) {
      const clamped = isFloat
        ? Math.min(parsed, minMax.max)
        : Math.max(0, Math.min(Math.round(parsed), minMax.max));
      setMinMax(side, clamped, minMax.max);
      setDraftMin(formatRangeNum(clamped, isFloat));
    } else {
      setDraftMin(formatRangeNum(minMax.min, isFloat));
    }
  };

  const commitMax = () => {
    editingMaxRef.current = false;
    const trimmed = draftMax.trim();
    const parsed = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(parsed)) {
      const clamped = isFloat
        ? Math.max(parsed, minMax.min)
        : Math.min(65535, Math.max(Math.round(parsed), minMax.min));
      setMinMax(side, minMax.min, clamped);
      setDraftMax(formatRangeNum(clamped, isFloat));
    } else {
      setDraftMax(formatRangeNum(minMax.max, isFloat));
    }
  };

  const commitPct = () => {
    editingPctRef.current = false;
    const trimmed = draftPct.trim();
    const parsed = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(parsed)) {
      const clamped = clampPercentileValue(parsed);
      setDraftPct(String(clamped));
      if (clamped !== percentileClip) {
        applyPercentileMinMax(side, clamped);
      }
    } else {
      setDraftPct(String(percentileClip));
    }
  };

  const stepMinBy = (dir: 1 | -1, shiftKey: boolean) => {
    const step = computeWheelStep(trackMax - trackMin, isFloat, shiftKey);
    const nextMin = isFloat
      ? Math.min(minMax.min + dir * step, minMax.max)
      : Math.max(0, Math.min(Math.round(minMax.min + dir * step), minMax.max));
    setMinMax(side, nextMin, minMax.max);
    setDraftMin(formatRangeNum(nextMin, isFloat));
  };

  const stepMaxBy = (dir: 1 | -1, shiftKey: boolean) => {
    const step = computeWheelStep(trackMax - trackMin, isFloat, shiftKey);
    const nextMax = isFloat
      ? Math.max(minMax.max + dir * step, minMax.min)
      : Math.min(65535, Math.max(Math.round(minMax.max + dir * step), minMax.min));
    setMinMax(side, minMax.min, nextMax);
    setDraftMax(formatRangeNum(nextMax, isFloat));
  };

  const stepPctBy = (dir: 1 | -1, shiftKey: boolean) => {
    const step = shiftKey ? 0.1 : 0.5;
    const nextRaw = Math.round((percentileClip + dir * step) * 1000) / 1000;
    const nextPct = clampPercentileValue(Math.max(1, Math.min(100, nextRaw)));
    setDraftPct(String(nextPct));
    applyPercentileMinMax(side, nextPct);
  };

  useNonPassiveWheel(minInputRef, stepMinBy);
  useNonPassiveWheel(maxInputRef, stepMaxBy);
  useNonPassiveWheel(pctInputRef, stepPctBy);

  const formattedActualMin = formatRangeNum(actualMin, isFloat);
  const formattedActualMax = formatRangeNum(actualMax, isFloat);

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {label && <span className="font-medium text-[var(--foreground)]">{label}</span>}

      <Badge variant={minMax.isManualLocked ? 'left' : 'neutral'}>
        {minMax.isManualLocked ? '锁定' : '自动'}
      </Badge>

      {/* [Min input] [DualRangeSlider] [Max input] */}
      <div className="flex items-center gap-1.5">
        <input
          ref={minInputRef}
          type="text"
          inputMode={isFloat ? 'decimal' : 'numeric'}
          aria-label="Min"
          value={draftMin}
          onFocus={() => {
            editingMinRef.current = true;
          }}
          onChange={(e) => {
            const raw = e.target.value;
            setDraftMin(raw);
            const trimmed = raw.trim();
            if (isIncompleteNumericDraft(trimmed, isFloat)) return;
            const parsed = Number(trimmed);
            if (!Number.isFinite(parsed)) return;
            if (isFloat) {
              if (parsed <= minMax.max) {
                setMinMax(side, parsed, minMax.max);
              }
            } else if (
              Number.isInteger(parsed) &&
              parsed >= 0 &&
              parsed <= Math.min(65535, minMax.max)
            ) {
              setMinMax(side, parsed, minMax.max);
            }
          }}
          onBlur={commitMin}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              stepMinBy(1, e.shiftKey);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              stepMinBy(-1, e.shiftKey);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              commitMin();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              editingMinRef.current = false;
              setDraftMin(formatRangeNum(minMax.min, isFloat));
              e.currentTarget.blur();
            }
          }}
          title="窗口下限 Min（支持滚轮与方向键，按住 Shift 精细微调）"
          className={`app-no-drag h-6 ${
            isFloat ? 'w-[70px]' : 'w-[60px]'
          } px-1.5 text-center rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]`}
        />

        <DualRangeSlider
          minValue={minMax.min}
          maxValue={minMax.max}
          trackMin={trackMin}
          trackMax={trackMax}
          isFloat={isFloat}
          histogram={histogram}
          onChange={(nextMin, nextMax) => setMinMax(side, nextMin, nextMax)}
        />

        <input
          ref={maxInputRef}
          type="text"
          inputMode={isFloat ? 'decimal' : 'numeric'}
          aria-label="Max"
          value={draftMax}
          onFocus={() => {
            editingMaxRef.current = true;
          }}
          onChange={(e) => {
            const raw = e.target.value;
            setDraftMax(raw);
            const trimmed = raw.trim();
            if (isIncompleteNumericDraft(trimmed, isFloat)) return;
            const parsed = Number(trimmed);
            if (!Number.isFinite(parsed)) return;
            if (isFloat) {
              if (parsed >= minMax.min) {
                setMinMax(side, minMax.min, parsed);
              }
            } else if (
              Number.isInteger(parsed) &&
              parsed >= minMax.min &&
              parsed <= 65535
            ) {
              setMinMax(side, minMax.min, parsed);
            }
          }}
          onBlur={commitMax}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              stepMaxBy(1, e.shiftKey);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              stepMaxBy(-1, e.shiftKey);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              commitMax();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              editingMaxRef.current = false;
              setDraftMax(formatRangeNum(minMax.max, isFloat));
              e.currentTarget.blur();
            }
          }}
          title="窗口上限 Max（支持滚轮与方向键，按住 Shift 精细微调）"
          className={`app-no-drag h-6 ${
            isFloat ? 'w-[70px]' : 'w-[60px]'
          } px-1.5 text-center rounded-md bg-[var(--muted)]/80 border border-[var(--border)] text-[var(--foreground)] tabular-nums text-[11px] outline-none focus:border-[var(--ring)]`}
        />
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
          ariaLabel="滑块量程档位"
          value={sliderRangeMode === 'fit' ? 'fit' : String(minMax.sliderCeiling)}
          onChange={(val) =>
            setSliderRangeMode(side, val === 'fit' ? 'fit' : (Number(val) as SliderCeiling))
          }
          options={UINT16_RANGE_OPTIONS}
        />
      )}

      {/* Editable percentile outlier clip capsule */}
      <div className="app-no-drag h-6 inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--island)]/75 overflow-hidden shadow-2xs">
        <button
          type="button"
          onClick={() => applyPercentileMinMax(side)}
          title={`裁剪头尾离群极值，保留中心 ${percentileClip}% 像素`}
          className="app-no-drag h-full px-2.5 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--muted)]/80 active:bg-[var(--selection)] transition-colors cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]/40"
        >
          去极值
        </button>
        <div className="w-px h-3.5 bg-[var(--border)] shrink-0" />
        <label
          className="app-no-drag inline-flex items-center h-full pr-2 pl-1 text-[11px] text-[var(--muted-foreground)] cursor-text"
          title="输入保留像素百分比 (1~100%)，滚轮或方向键步进调整（Shift 0.1% 精调）"
        >
          <input
            ref={pctInputRef}
            type="text"
            inputMode="decimal"
            aria-label="去极值保留百分比"
            value={draftPct}
            onFocus={() => {
              editingPctRef.current = true;
            }}
            onChange={(e) => setDraftPct(e.target.value)}
            onBlur={commitPct}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                stepPctBy(1, e.shiftKey);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                stepPctBy(-1, e.shiftKey);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                editingPctRef.current = false;
                const trimmed = draftPct.trim();
                const parsed = Number(trimmed);
                if (trimmed !== '' && Number.isFinite(parsed)) {
                  const clamped = clampPercentileValue(parsed);
                  setDraftPct(String(clamped));
                  applyPercentileMinMax(side, clamped);
                } else {
                  setDraftPct(String(percentileClip));
                }
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                editingPctRef.current = false;
                setDraftPct(String(percentileClip));
                e.currentTarget.blur();
              }
            }}
            className="app-no-drag w-[42px] h-full bg-transparent text-center tabular-nums text-[11px] text-[var(--foreground)] outline-none"
          />
          <span className="select-none opacity-75">%</span>
        </label>
      </div>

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

  const linkedFrames = useMemo(() => [left.frame, right.frame], [left.frame, right.frame]);
  const leftFrames = useMemo(() => [left.frame], [left.frame]);
  const rightFrames = useMemo(() => [right.frame], [right.frame]);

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
              framesForHistogram={linkedFrames}
              sliderRangeMode={left.sliderRangeMode}
              fitAnchorBounds={left.fitAnchorBounds}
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
                  framesForHistogram={leftFrames}
                  sliderRangeMode={left.sliderRangeMode}
                  fitAnchorBounds={left.fitAnchorBounds}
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
                  framesForHistogram={rightFrames}
                  sliderRangeMode={right.sliderRangeMode}
                  fitAnchorBounds={right.fitAnchorBounds}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import {
  Columns2,
  Copy,
  Crosshair,
  Folder,
  FolderOpen,
  Maximize,
  Minus,
  Monitor,
  Moon,
  PanelLeft,
  SplitSquareHorizontal,
  Square,
  Sun,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { InterpolationMethod, ThemeMode, WindowStateInfo } from '@shared/types';
import { useAppStore } from '@renderer/store/useAppStore';
import { AppLogoIcon } from '@renderer/components/AppLogoIcon';
import { Button } from '@renderer/components/ui/Button';
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl';

const INTERPOLATION_OPTIONS: Array<{ value: InterpolationMethod; label: string }> = [
  { value: 'nearest', label: 'Nearest' },
  { value: 'bilinear', label: 'Bilinear' },
  { value: 'bicubic', label: 'Bicubic' },
  { value: 'box', label: 'Box' }
];

const THEME_TOOLTIPS: Record<ThemeMode, string> = {
  system: '外观：跟随系统 (点击切换浅色)',
  light: '外观：浅色模式 (点击切换深色)',
  dark: '外观：深色模式 (点击切换跟随系统)'
};

function detectFallbackPlatform(): string {
  if (typeof navigator === 'undefined') return 'darwin';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('windows')) return 'win32';
  if (ua.includes('linux')) return 'linux';
  return 'darwin';
}

export const TitleBar: React.FC = () => {
  const [winState, setWinState] = useState<WindowStateInfo>(() => ({
    platform: detectFallbackPlatform(),
    isMaximized: false,
    isFullScreen: false
  }));

  const viewMode = useAppStore((s) => s.viewMode);
  const compareLayout = useAppStore((s) => s.compareLayout);
  const interpolation = useAppStore((s) => s.interpolation);
  const pairingMode = useAppStore((s) => s.pairingMode);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const showFloatingHud = useAppStore((s) => s.showFloatingHud);
  const themeMode = useAppStore((s) => s.themeMode);
  const zoom = useAppStore((s) => s.viewport.zoom);

  const setViewMode = useAppStore((s) => s.setViewMode);
  const setCompareLayout = useAppStore((s) => s.setCompareLayout);
  const setInterpolation = useAppStore((s) => s.setInterpolation);
  const setPairingMode = useAppStore((s) => s.setPairingMode);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const toggleFloatingHud = useAppStore((s) => s.toggleFloatingHud);
  const cycleThemeMode = useAppStore((s) => s.cycleThemeMode);
  const zoomAtCenter = useAppStore((s) => s.zoomAtCenter);
  const setZoomOneToOne = useAppStore((s) => s.setZoomOneToOne);
  const fitViewport = useAppStore((s) => s.fitViewport);
  const openFilesViaDialog = useAppStore((s) => s.openFilesViaDialog);
  const openFolderViaDialog = useAppStore((s) => s.openFolderViaDialog);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    let mounted = true;
    void api.getWindowState().then((state) => {
      if (mounted) {
        setWinState(state);
      }
    });

    const unsubscribe = api.onWindowStateChange((state) => {
      setWinState(state);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const isMac = winState.platform === 'darwin';
  const isWin = winState.platform === 'win32';
  const isLinux = !isMac && !isWin;
  const zoomPercent = Math.round(zoom * 100);
  const themeTooltip = THEME_TOOLTIPS[themeMode];

  const renderThemeIcon = () => {
    if (themeMode === 'light') {
      return <Sun className="w-4 h-4" strokeWidth={1.75} />;
    }
    if (themeMode === 'dark') {
      return <Moon className="w-4 h-4" strokeWidth={1.75} />;
    }
    return <Monitor className="w-4 h-4" strokeWidth={1.75} />;
  };

  return (
    <header
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).closest('.app-no-drag, button, select, input')) {
          void window.electronAPI?.windowControl('double-click-titlebar');
        }
      }}
      style={isWin ? { minHeight: 'max(40px, env(titlebar-area-height, 40px))' } : undefined}
      className="min-h-10 shrink-0 flex items-center justify-between gap-2 px-2 select-none app-drag-region"
    >
      {/* Leading group */}
      <div className="flex items-center gap-1 min-w-0">
        {isMac ? (
          <div
            className={`shrink-0 transition-[width] duration-150 ${
              winState.isFullScreen ? 'w-1' : 'w-[78px]'
            }`}
          />
        ) : (
          <AppLogoIcon className="w-5 h-5 shrink-0 ml-1 mr-0.5" />
        )}

        <Button
          variant="ghost"
          size="icon-sm"
          active={sidebarOpen}
          onClick={toggleSidebar}
          title="切换目录栏 (⌘B)"
          aria-label="切换目录栏"
        >
          <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
        </Button>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => void openFilesViaDialog('left')}
          title="打开图像文件 (支持多选对比)"
        >
          <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>打开</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => void openFolderViaDialog('left')}
          title="打开文件夹"
        >
          <Folder className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span className="hidden lg:inline">目录</span>
        </Button>
      </div>

      {/* Center group: Unified capsule controls */}
      <div className="flex items-center gap-1.5 min-w-0">
        <SegmentedControl
          ariaLabel="视图模式"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'single', label: '单图' },
            { value: 'compare', label: '对比' }
          ]}
        />

        {viewMode === 'compare' && (
          <>
            <SegmentedControl
              ariaLabel="对比布局"
              value={compareLayout}
              onChange={setCompareLayout}
              options={[
                {
                  value: 'side-by-side',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      <Columns2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      并排
                    </span>
                  ),
                  title: '左右并排对比'
                },
                {
                  value: 'curtain',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      <SplitSquareHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                      卷帘
                    </span>
                  ),
                  title: '卷帘分割对比'
                }
              ]}
            />

            <SegmentedControl
              ariaLabel="配对模式"
              className="hidden xl:inline-flex"
              size="xs"
              value={pairingMode}
              onChange={setPairingMode}
              options={[
                { value: 'sequence', label: '顺序', title: '按列表顺序同步切图' },
                { value: 'stem', label: '同名', title: '按同名主干配对切图' }
              ]}
            />
          </>
        )}

        <div className="app-no-drag inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-[var(--foreground)]/[0.06] ring-1 ring-[var(--border)]">
          <select
            aria-label="插值算法"
            value={interpolation}
            onChange={(e) => {
              setInterpolation(e.target.value as InterpolationMethod);
              e.currentTarget.blur();
            }}
            className="bg-transparent text-[12px] font-medium text-[var(--foreground)] outline-none cursor-pointer"
          >
            {INTERPOLATION_OPTIONS.map((opt) => (
              <option
                key={opt.value}
                value={opt.value}
                className="bg-[var(--popover)] text-[var(--foreground)]"
              >
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Trailing group */}
      <div className="flex items-center gap-1 shrink-0">
        <div className="app-no-drag inline-flex items-center h-7 rounded-lg bg-[var(--foreground)]/[0.06] ring-1 ring-[var(--border)] px-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => zoomAtCenter(1 / 1.25)}
            title="缩小"
            aria-label="缩小"
          >
            <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.75} />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            onClick={setZoomOneToOne}
            title="100% 原始像素尺寸"
            className="tabular-nums"
          >
            100%
          </Button>
          <Button
            variant="ghost"
            size="xs"
            onClick={fitViewport}
            title="适应窗口"
          >
            <Maximize className="w-3 h-3" strokeWidth={1.75} />
            <span className="hidden sm:inline">适应</span>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => zoomAtCenter(1.25)}
            title="放大"
            aria-label="放大"
          >
            <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
          </Button>
          <span className="mx-0.5 h-3.5 w-px bg-[var(--border)]" aria-hidden="true" />
          <span className="px-1.5 text-[11px] text-[var(--muted-foreground)] tabular-nums min-w-[42px] text-right">
            {zoomPercent}%
          </span>
        </div>

        <Button
          variant="ghost"
          size="icon-sm"
          active={showFloatingHud}
          onClick={toggleFloatingHud}
          title="切换跟随像素浮窗"
          aria-label="切换跟随像素浮窗"
        >
          <Crosshair className="w-4 h-4" strokeWidth={1.75} />
        </Button>

        <Button
          variant="ghost"
          size="icon-sm"
          onClick={cycleThemeMode}
          title={themeTooltip}
          aria-label={themeTooltip}
        >
          {renderThemeIcon()}
        </Button>

        {isWin && (
          <div
            style={{
              width: 'max(138px, calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)))'
            }}
            className="shrink-0"
          />
        )}
        {isLinux && (
          <div className="app-no-drag flex items-center gap-1 ml-1 shrink-0">
            <button
              type="button"
              aria-label="最小化"
              onClick={() => void window.electronAPI?.windowControl('minimize')}
              className="size-6 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)] transition-colors cursor-pointer outline-none"
            >
              <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label={winState.isMaximized ? '还原' : '最大化'}
              onClick={() => void window.electronAPI?.windowControl('toggle-maximize')}
              className="size-6 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:bg-[var(--foreground)]/[0.08] hover:text-[var(--foreground)] transition-colors cursor-pointer outline-none"
            >
              {winState.isMaximized ? (
                <Copy className="w-3 h-3" strokeWidth={1.75} />
              ) : (
                <Square className="w-3 h-3" strokeWidth={1.75} />
              )}
            </button>
            <button
              type="button"
              aria-label="关闭"
              onClick={() => void window.electronAPI?.windowControl('close')}
              className="size-6 rounded-full flex items-center justify-center text-[var(--muted-foreground)] hover:bg-red-500 hover:text-white transition-colors cursor-pointer outline-none"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

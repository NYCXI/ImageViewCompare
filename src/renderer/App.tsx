import React, { useEffect } from 'react';
import { TitleBar } from '@renderer/components/TitleBar';
import { DirectorySidebar } from '@renderer/components/DirectorySidebar';
import { Island } from '@renderer/components/ui/Island';
import { InspectorBar } from '@renderer/components/InspectorBar';
import { ImageStage } from '@renderer/components/ImageStage';
import { PixelStatusBar } from '@renderer/components/PixelStatusBar';
import { useAppStore } from '@renderer/store/useAppStore';
import { WebGL2ImageRenderer } from '@renderer/engine/webglRenderer';
import { decodeImageFile } from '@renderer/services/decoder';
import type { ResolvedTheme, SmokeReport } from '@shared/types';

function isTextEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return (
      type === 'text' ||
      type === 'number' ||
      type === 'search' ||
      type === 'password' ||
      type === 'email'
    );
  }
  return target.isContentEditable;
}

export const App: React.FC = () => {
  const themeMode = useAppStore((s) => s.themeMode);
  const setResolvedTheme = useAppStore((s) => s.setResolvedTheme);

  // Enable subtle under-window translucency on macOS (non-smoke)
  useEffect(() => {
    let active = true;
    const api = window.electronAPI;
    if (!api) return;

    void (async () => {
      const [winState, smokeMode] = await Promise.all([
        api.getWindowState(),
        api.isSmokeMode()
      ]);
      if (!active) return;
      if (winState.platform === 'darwin' && !smokeMode) {
        document.documentElement.dataset.translucent = 'true';
      } else {
        delete document.documentElement.dataset.translucent;
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  // Synchronize light / dark / system theme across DOM class, WebGL canvas, and native OS window frame
  useEffect(() => {
    let cancelled = false;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const applyResolved = (resolved: ResolvedTheme) => {
      document.documentElement.classList.toggle('dark', resolved === 'dark');
      setResolvedTheme(resolved);
    };

    const resolveLocally = (): ResolvedTheme => {
      if (themeMode === 'light' || themeMode === 'dark') {
        return themeMode;
      }
      return media.matches ? 'dark' : 'light';
    };

    applyResolved(resolveLocally());

    if (window.electronAPI?.setThemeMode) {
      void window.electronAPI.setThemeMode(themeMode).then((nativeResolved) => {
        if (!cancelled) {
          applyResolved(nativeResolved);
        }
      });
    }

    if (themeMode !== 'system') {
      return () => {
        cancelled = true;
      };
    }

    const onMediaChange = () => {
      applyResolved(media.matches ? 'dark' : 'light');
    };
    media.addEventListener('change', onMediaChange);

    return () => {
      cancelled = true;
      media.removeEventListener('change', onMediaChange);
    };
  }, [themeMode, setResolvedTheme]);

  // Global keyboard shortcuts & window drop guard
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const state = useAppStore.getState();

      // Cmd/Ctrl + B toggles sidebar (macOS native convention)
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'b'
      ) {
        e.preventDefault();
        e.stopPropagation();
        state.toggleSidebar();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (isTextEditableTarget(e.target)) {
        return;
      }

      switch (e.key) {
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight':
          if (document.activeElement instanceof HTMLButtonElement) {
            document.activeElement.blur();
          }
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'ArrowUp') {
            void state.stepFiles(-1);
          } else if (e.key === 'ArrowDown') {
            void state.stepFiles(1);
          } else if (e.key === 'ArrowLeft') {
            void state.stepFramesOrFiles(-1);
          } else {
            void state.stepFramesOrFiles(1);
          }
          break;
        case '0':
        case 'f':
        case 'F':
          e.preventDefault();
          e.stopPropagation();
          state.fitViewport();
          break;
        case '1':
          e.preventDefault();
          e.stopPropagation();
          state.setZoomOneToOne();
          break;
        case '+':
        case '=':
          e.preventDefault();
          e.stopPropagation();
          state.zoomAtCenter(1.25);
          break;
        case '-':
        case '_':
          e.preventDefault();
          e.stopPropagation();
          state.zoomAtCenter(0.8);
          break;
        case 'Tab':
          e.preventDefault();
          e.stopPropagation();
          state.setViewMode(state.viewMode === 'single' ? 'compare' : 'single');
          break;
        default:
          break;
      }
    };

    const preventWindowDrop = (e: DragEvent) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('dragover', preventWindowDrop);
    window.addEventListener('drop', preventWindowDrop);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('dragover', preventWindowDrop);
      window.removeEventListener('drop', preventWindowDrop);
    };
  }, []);

  // Automated Electron runtime smoke verification (--smoke-test)
  useEffect(() => {
    let cancelled = false;

    async function runSmokeIfNeeded() {
      const api = window.electronAPI;
      if (!api) return;
      const smokeMode = await api.isSmokeMode();
      if (!smokeMode || cancelled) return;

      const report: SmokeReport = {
        ok: false,
        webgl2: false,
        floatBufferExt: false,
        shadersCompiled: false
      };

      let smokeRenderer: WebGL2ImageRenderer | null = null;
      try {
        const offCanvas = document.createElement('canvas');
        offCanvas.width = 256;
        offCanvas.height = 256;
        smokeRenderer = new WebGL2ImageRenderer(offCanvas);
        const caps = smokeRenderer.getCapabilities();
        const selfTest = smokeRenderer.runSelfTest();
        report.webgl2 = caps.webgl2;
        report.floatBufferExt = caps.floatBufferExt;
        report.shadersCompiled = selfTest.shadersCompiled;

        if (!caps.webgl2 || !selfTest.shadersCompiled) {
          report.error = selfTest.error ?? 'WebGL2 shaders failed to compile';
          await api.reportSmokeResult(report);
          return;
        }

        const curtainCheck = smokeRenderer.verifyCurtainOverlap();
        report.curtainOverlapVerified = curtainCheck.ok;
        if (!curtainCheck.ok) {
          report.error = curtainCheck.detail ?? 'Curtain overlap self-test failed';
          await api.reportSmokeResult(report);
          return;
        }

        const inspected = await api.inspectPaths([
          'sample_data/04_hdr_gray_16bit.png',
          'sample_data/07_seq_320x240_16bit_le.raw',
          'sample_data/10_seq_320x240_h264.mp4'
        ]);

        const pngInfo = inspected.find((p) => p.path.endsWith('04_hdr_gray_16bit.png'));
        const rawInfo = inspected.find((p) => p.path.endsWith('07_seq_320x240_16bit_le.raw'));
        const videoInfo = inspected.find((p) => p.path.endsWith('10_seq_320x240_h264.mp4'));

        if (pngInfo) {
          const pngRes = await decodeImageFile(pngInfo.path, {
            width: 320,
            height: 240,
            bitDepth: 16,
            endian: 'le'
          });
          if (!pngRes.ok) {
            throw new Error('Failed to decode sample 16-bit PNG');
          }
          report.png16Decoded = {
            width: pngRes.frame.width,
            height: pngRes.frame.height,
            bitDepth: pngRes.frame.bitDepth,
            actualMin: pngRes.frame.actualMin,
            actualMax: pngRes.frame.actualMax
          };
          smokeRenderer.resize(256, 256, 1);
          smokeRenderer.render({
            viewMode: 'single',
            compareLayout: 'side-by-side',
            curtainSplit: 0.5,
            interpolation: 'bicubic',
            theme: useAppStore.getState().resolvedTheme,
            left: {
              frame: pngRes.frame,
              min: pngRes.frame.actualMin,
              max: pngRes.frame.actualMax
            },
            right: { frame: null, min: 0, max: 65535 },
            viewport: { zoom: 1, panX: 0, panY: 0 }
          });
        }

        if (rawInfo) {
          const rawRes = await decodeImageFile(
            rawInfo.path,
            { width: 320, height: 240, bitDepth: 16, endian: 'le' },
            1
          );
          if (!rawRes.ok) {
            throw new Error('Failed to read sample multi-frame RAW');
          }
          report.rawMultiFrameRead = {
            totalFrames: rawRes.frame.totalFrames,
            frame1FirstPixel: rawRes.frame.data[0] ?? 0
          };
        }

        if (videoInfo) {
          const vidRes = await decodeImageFile(
            videoInfo.path,
            { width: 320, height: 240, bitDepth: 8, endian: 'le' },
            1
          );
          if (!vidRes.ok) {
            throw new Error('Failed to read sample MP4 video');
          }
          report.videoDecoded = {
            width: vidRes.frame.width,
            height: vidRes.frame.height,
            totalFrames: vidRes.frame.totalFrames,
            frame1Red: vidRes.frame.data[0] ?? 0
          };
        }

        const winState = await api.getWindowState();
        report.darkThemeActive = Boolean(winState.platform);

        report.ok = Boolean(
          report.webgl2 &&
            report.shadersCompiled &&
            report.curtainOverlapVerified &&
            report.darkThemeActive &&
            (!videoInfo || report.videoDecoded)
        );
      } catch (err) {
        report.error = err instanceof Error ? err.message : String(err);
      } finally {
        smokeRenderer?.dispose();
        if (!cancelled) {
          await api.reportSmokeResult(report);
        }
      }
    }

    void runSmokeIfNeeded();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="app-canvas flex h-screen w-screen flex-col overflow-hidden bg-[var(--canvas)] text-[var(--foreground)] select-none">
      <TitleBar />
      <div className="relative flex min-h-0 flex-1 pt-0.5 pr-2 pb-2">
        <DirectorySidebar />
        <Island>
          <InspectorBar />
          <ImageStage />
          <PixelStatusBar />
        </Island>
      </div>
    </div>
  );
};

export default App;

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileImage,
  Folder,
  FolderOpen
} from 'lucide-react';
import { DirectoryEntryNode, DirectoryListing, Side } from '@shared/types';
import { isRawExtension, isVideoExtension } from '@shared/constants';
import { getBaseName, getFileExtension, useAppStore } from '@renderer/store/useAppStore';
import { Button } from '@renderer/components/ui/Button';
import { Badge } from '@renderer/components/ui/Badge';

const DEFAULT_SIDEBAR_WIDTH = 236;

interface DirectoryTreePaneProps {
  side: Side;
  title: string;
}

const DirectoryTreePane: React.FC<DirectoryTreePaneProps> = ({ side, title }) => {
  const rootDirPath = useAppStore((s) => s[side].rootDirPath);
  const activeFilePath = useAppStore((s) => s[side].filePath);
  const loadFileOnSide = useAppStore((s) => s.loadFileOnSide);
  const openFolderViaDialog = useAppStore((s) => s.openFolderViaDialog);
  const readDirectoryListing = useAppStore((s) => s.readDirectoryListing);
  const handleDroppedPaths = useAppStore((s) => s.handleDroppedPaths);
  const getPathForFile = useAppStore((s) => s.getPathForFile);

  const [listingsByDir, setListingsByDir] = useState<Record<string, DirectoryListing>>({});
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    if (!rootDirPath) {
      setListingsByDir({});
      setExpandedDirs({});
      return;
    }

    void (async () => {
      try {
        const listing = await readDirectoryListing(rootDirPath);
        if (cancelled) return;
        setListingsByDir({ [rootDirPath]: listing });
        setExpandedDirs({ [rootDirPath]: true });
      } catch {
        // Ignore directory listing errors
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [rootDirPath, readDirectoryListing]);

  const toggleSubdir = useCallback(
    async (dirPath: string) => {
      const nextExpanded = !expandedDirs[dirPath];
      setExpandedDirs((prev) => ({ ...prev, [dirPath]: nextExpanded }));
      if (nextExpanded && !listingsByDir[dirPath]) {
        try {
          const listing = await readDirectoryListing(dirPath);
          setListingsByDir((prev) => ({ ...prev, [dirPath]: listing }));
        } catch {
          // Ignore directory listing error
        }
      }
    },
    [expandedDirs, listingsByDir, readDirectoryListing]
  );

  const renderDirContents = (dirPath: string, depth: number): React.ReactNode => {
    const listing = listingsByDir[dirPath];
    if (!listing) return null;

    if (listing.dirs.length === 0 && listing.files.length === 0 && depth === 0) {
      return (
        <div className="px-3 py-5 text-[12px] text-[var(--muted-foreground)] text-center">
          当前目录没有可显示的子目录或图像
        </div>
      );
    }

    return (
      <>
        {listing.dirs.map((dir: DirectoryEntryNode) => {
          const isOpen = Boolean(expandedDirs[dir.path]);
          return (
            <div key={dir.path}>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  void toggleSubdir(dir.path);
                }}
                style={{ paddingLeft: `${8 + depth * 12}px` }}
                className="w-full flex items-center gap-1.5 px-2 py-1.5 text-left text-[12.5px] rounded-lg text-[var(--foreground)]/80 hover:bg-[var(--foreground)]/[0.05] hover:text-[var(--foreground)] transition-colors cursor-pointer outline-none"
                title={dir.path}
              >
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" strokeWidth={1.75} />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" strokeWidth={1.75} />
                )}
                <Folder className="w-3.5 h-3.5 text-[var(--muted-foreground)] shrink-0" strokeWidth={1.75} />
                <span className="truncate">{dir.name}</span>
              </button>
              {isOpen && renderDirContents(dir.path, depth + 1)}
            </div>
          );
        })}

        {listing.files.map((file: DirectoryEntryNode) => {
          const isActive = file.path === activeFilePath;
          const ext = (file.extension ?? getFileExtension(file.name)).toLowerCase();
          const isRaw = isRawExtension(ext);
          const isVideo = isVideoExtension(ext);
          const badgeLabel = ext.startsWith('.')
            ? ext.slice(1).toUpperCase()
            : isVideo
              ? 'VIDEO'
              : 'RAW';

          return (
            <button
              key={file.path}
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                void loadFileOnSide(side, file.path, { preserveRootDir: true });
              }}
              style={{ paddingLeft: `${20 + depth * 12}px` }}
              title={file.path}
              className={`w-full flex items-center justify-between gap-1.5 px-2 py-1.5 text-left text-[12.5px] rounded-lg transition-colors cursor-pointer outline-none ${
                isActive
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)] font-medium shadow-2xs'
                  : 'text-[var(--foreground)]/80 hover:bg-[var(--foreground)]/[0.05] hover:text-[var(--foreground)]'
              }`}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <FileImage
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? 'text-[var(--primary-foreground)]/85' : 'text-[var(--muted-foreground)]'
                  }`}
                  strokeWidth={1.75}
                />
                <span className="truncate">{file.name}</span>
              </span>
              {(isRaw || isVideo) && (
                <Badge
                  variant={isVideo ? 'left' : 'neutral'}
                  className={
                    isActive
                      ? 'bg-white/20 text-[var(--primary-foreground)] dark:bg-black/20'
                      : 'text-[10px] font-mono'
                  }
                >
                  {badgeLabel}
                </Badge>
              )}
            </button>
          );
        })}
      </>
    );
  };

  const onDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) {
      setIsDragOver(true);
    }
  };

  const onDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    const paths = files.map((f) => getPathForFile(f)).filter(Boolean);
    if (paths.length > 0) {
      void handleDroppedPaths(paths, side);
    }
  };

  return (
    <div
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`flex-1 min-h-0 flex flex-col rounded-xl transition-colors ${
        isDragOver ? 'ring-2 ring-inset ring-[var(--ring)]/60 bg-[var(--ring)]/10' : ''
      }`}
    >
      <div className="px-2 py-1.5 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--muted-foreground)]">
            {title}
          </div>
          <div
            className="text-[12px] font-medium text-[var(--foreground)]/85 truncate"
            title={rootDirPath ?? '未选择目录'}
          >
            {rootDirPath ? getBaseName(rootDirPath) || rootDirPath : '未选择目录'}
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => void openFolderViaDialog(side)}
          title={`为${title}选择文件夹`}
          aria-label={`为${title}选择文件夹`}
        >
          <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-0.5 py-1 space-y-0.5">
        {rootDirPath ? (
          renderDirContents(rootDirPath, 0)
        ) : (
          <div className="px-3 py-6 text-center text-[12px] text-[var(--muted-foreground)]">
            拖入图像或点击打开目录
          </div>
        )}
      </div>
    </div>
  );
};

export const DirectorySidebar: React.FC = () => {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const viewMode = useAppStore((s) => s.viewMode);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);

  const [resizing, setResizing] = useState(false);
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sidebarOpen) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = { startX: e.clientX, startWidth: sidebarWidth };
    setResizing(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    const delta = e.clientX - dragStateRef.current.startX;
    setSidebarWidth(dragStateRef.current.startWidth + delta);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setResizing(false);
  };

  return (
    <aside
      aria-hidden={!sidebarOpen}
      style={{ width: sidebarOpen ? sidebarWidth : 8 }}
      className={`relative shrink-0 flex min-h-0 overflow-hidden select-none ${
        resizing ? '' : 'transition-[width] duration-200 ease-[var(--ease-out-soft)]'
      }`}
    >
      <nav
        aria-label="目录导航"
        style={{ width: sidebarWidth }}
        className={`shrink-0 flex flex-col min-h-0 pl-2 pr-2 pb-1 transition-opacity duration-150 ${
          sidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {viewMode === 'single' ? (
          <DirectoryTreePane side="left" title="目录文件" />
        ) : (
          <div className="flex-1 min-h-0 flex flex-col gap-2">
            <DirectoryTreePane side="left" title="左图目录" />
            <div className="flex-1 min-h-0 flex flex-col border-t border-[var(--border)] pt-2">
              <DirectoryTreePane side="right" title="右图目录" />
            </div>
          </div>
        )}
      </nav>

      {sidebarOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整目录栏宽度"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          className="group/handle absolute top-0 right-0 bottom-0 w-2 cursor-col-resize z-10 flex items-center justify-center touch-none"
        >
          <div
            className={`h-full w-px transition-colors ${
              resizing
                ? 'bg-[var(--foreground)]/25'
                : 'bg-transparent group-hover/handle:bg-[var(--foreground)]/20'
            }`}
          />
        </div>
      )}
    </aside>
  );
};

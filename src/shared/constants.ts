export const STANDARD_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.bmp', '.webp'] as const;
export const RAW_IMAGE_EXTENSIONS = ['.bin', '.yuv', '.raw'] as const;
export const ALL_SUPPORTED_EXTENSIONS = [
  ...STANDARD_IMAGE_EXTENSIONS,
  ...RAW_IMAGE_EXTENSIONS
] as const;

export const DEFAULT_RAW_CONFIG = {
  width: 640,
  height: 480,
  bitDepth: 16 as const,
  endian: 'le' as const
};

export const COMMON_RAW_RESOLUTIONS: ReadonlyArray<{ width: number; height: number }> = [
  { width: 3840, height: 2160 },
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
  { width: 1024, height: 1024 },
  { width: 1024, height: 768 },
  { width: 800, height: 600 },
  { width: 720, height: 480 },
  { width: 640, height: 512 },
  { width: 640, height: 480 },
  { width: 512, height: 512 },
  { width: 320, height: 240 },
  { width: 256, height: 256 },
  { width: 128, height: 128 }
];

export const SLIDER_CEILING_PRESETS = [
  { label: '10b', ceiling: 1023 as const },
  { label: '12b', ceiling: 4095 as const },
  { label: '14b', ceiling: 16383 as const },
  { label: '16b', ceiling: 65535 as const }
] as const;

export function isRawExtension(ext: string): boolean {
  const normalized = ext.toLowerCase();
  return (RAW_IMAGE_EXTENSIONS as readonly string[]).includes(normalized);
}

export function isSupportedExtension(ext: string): boolean {
  const normalized = ext.toLowerCase();
  return (ALL_SUPPORTED_EXTENSIONS as readonly string[]).includes(normalized);
}

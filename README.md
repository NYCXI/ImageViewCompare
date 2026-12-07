# ImageViewCompare

跨平台（macOS / Windows / Ubuntu）高精度图像查看与双图对比桌面应用，基于 **Electron + React + TypeScript + WebGL2** 构建。

## 核心特性

- **多格式无损解码**
  - 常规图像：`.jpg`、`.jpeg`、`.png`（完整支持 **8-bit 与 16-bit 灰度/RGB/RGBA PNG**）、`.bmp`、`.webp`
  - 无头 YUV400 数据流：`.bin`、`.yuv`、`.raw`，支持自定义 `宽 × 高`、位深（`uint8` / `uint16`）、字节序（`Little-Endian` / `Big-Endian`）、多帧序列随机按帧读取与文件名参数智能识别
- **单图查看 & 双图对比**
  - 支持**左右并排分栏**与**卷帘重叠分割（可拖动分割线）**
  - 不限制两侧文件格式、通道数或位深；异构分辨率时自动将小图按所选插值算法高精度插值对齐至 `max(W1, W2) × max(H1, H2)`
- **WebGL2 浮点渲染与插值算法**
  - 原生 `R32F` / `RGBA32F` 浮点纹理渲染，支持 **`Nearest`、`Bilinear`、`Bicubic`、`Box`** 实时切换（对比模式下双侧同步）
  - 16-bit 图像先在原始浮点域完成插值，再执行 `clamp((val - min) / (max - min), 0, 1) * 255` 归一化截断；支持双侧同步联动或独立调节 `Min / Max` 滑块、位深预设（10/12/14/16-bit）及 `Auto` 重置
- **高效交互与目录树**
  - 单/双侧目录树浏览与外部拖入自动打开（拖入左/右视口分别加载，同时拖入 2 项自动进入对比模式）
  - 鼠标拖拽平移、滚轮/触控板光标中心缩放、`↑/↓` 切换目录文件（支持顺序配对与同名主干配对）、`←/→` 在多帧文件中同步切帧
  - 鼠标悬停像素探针：底部状态栏常驻 + 可开关跟随悬浮窗，显示映射前原始像素值、异构放大源坐标与插值后双侧差值

## 开发与构建命令

```bash
# 安装依赖
pnpm install

# 生成测试样本数据集（位于 sample_data/）
pnpm generate:samples

# 启动桌面端开发模式
pnpm dev

# 运行单元测试
pnpm vitest run

# 类型检查与生产构建
pnpm typecheck && pnpm build

# 打包各平台安装包
pnpm dist:mac      # macOS (.dmg)
pnpm dist:win      # Windows (.exe)
pnpm dist:linux    # Ubuntu (.AppImage / .deb)
```

## 快捷键

- `↑` / `↓`：切换目录上一张 / 下一张图像
- `←` / `→`：多帧 RAW 文件内切换上一帧 / 下一帧（单帧图像时切换目录上/下一张）
- `0` / `F` / 双击画布：适应窗口大小
- `1`：1:1 原始像素缩放（100%）
- `+` / `-`：放大 / 缩小
- `Tab`：切换单图 / 双图对比模式

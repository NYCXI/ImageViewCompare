# ImageViewCompare

用于**图像复原、超分辨率和热成像评估**的桌面图像查看器。可以并排查看输入与输出，用卷帘切换同一区域，或逐像素检查 16-bit 灰度值和多帧 YUV400 RAW。

支持 macOS、Windows 和 Linux，基于 Electron、React、TypeScript 和 WebGL2。

## 界面演示

![两张 16-bit 测试图在统一动态范围下并排显示，画布标出各自的原始尺寸](docs/images/side-by-side.jpg)

**并排对比。** 左图为 640 × 480 的合成分辨率测试图，右图为 320 × 240 的退化版本。应用将两图对齐到共同的画布。开启「联动」后，两图使用同一组 Min / Max，可直接对照条纹细节与灰阶差异。

![16-bit 小端 YUV400 RAW 序列查看界面，显示解析参数和当前帧](docs/images/raw-sequence.jpg)

**RAW 序列。** 打开 320 × 240 的 16-bit 小端样本后，可拖动底部帧滑块或用方向键跳帧。选择「全局极值」可用整段序列的最小值和最大值做显示映射，便于观察跨帧亮度变化。

## 快速开始

1. 点击「打开」或将图像拖入窗口。一起拖入两张图会进入对比模式，也可以将两张图分别拖到对应的视口。
2. 在顶部选择「并排」或「卷帘」。卷帘模式下拖动分割线，对照同一区域。滚轮以光标为中心缩放，拖动画布平移。
3. 将鼠标移到图像上。在底部状态栏读取原始像素值、源坐标和对齐后的差值（右图减左图）。顶部的十字准星可开启跟随式像素浮窗。
4. 打开 16-bit 图像时，用 Min / Max 调整显示窗口。打开无头 RAW 时，先核对宽高、位深和字节序。文件名中包含这些信息时，应用可尝试推断参数。

## 格式与对比选项

| 类型 | 支持范围 |
| --- | --- |
| PNG | 8-bit / 16-bit，灰度、RGB、RGBA |
| JPEG、BMP、WebP | 常规 8-bit 图像 |
| YUV400 RAW | `.raw`、`.yuv`、`.bin`，8-bit / 16-bit，16-bit 支持小端 / 大端，可逐帧读取 |

- **不同尺寸的图像**可按共同画布对齐，支持 Nearest、Bilinear、Bicubic 和 Box 插值。16-bit 图像先在浮点域插值，再按 Min / Max 做显示映射。
- **动态范围**可按图独立调整，也可以联动两侧 16-bit 图像。支持 10、12、14、16-bit 滑块量程和自动范围。
- **批量对比**可在两侧分别打开目录，按列表顺序或文件名主干配对，适合浏览同一批图像的不同处理结果。

## 从源码运行

需要 Node.js 22、pnpm 12 和支持 WebGL2 的图形环境。

```bash
git clone https://github.com/NYCXI/ImageViewCompare.git
cd ImageViewCompare
pnpm install --frozen-lockfile
pnpm generate:samples
pnpm dev
```

`pnpm generate:samples` 会在 `sample_data/` 下生成可选的演示样本。可用 `04_hdr_gray_16bit.png` 检查高位深映射，用 `07_seq_320x240_16bit_le.raw` 体验多帧浏览。

```bash
pnpm typecheck    # TypeScript 类型检查
pnpm vitest run   # 单元测试
pnpm build        # 生成生产构建
```

在相应平台上运行 `pnpm dist:mac`、`pnpm dist:win` 或 `pnpm dist:linux` 打包，产物输出到 `dist/`。

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `↑` / `↓` | 切换目录中的上一张 / 下一张图 |
| `←` / `→` | 切换 RAW 帧，无多帧文件时切换目录图像 |
| `0` / `F` / 双击画布 | 适应窗口 |
| `1` | 100% 原始像素尺寸 |
| `+` / `-` | 放大 / 缩小 |
| `Tab` | 切换单图 / 对比视图 |
| `⌘B` / `Ctrl+B` | 显示 / 隐藏目录栏 |

## 许可证

[MIT](LICENSE)

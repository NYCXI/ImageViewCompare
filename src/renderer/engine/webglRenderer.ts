import type {
  CompareLayout,
  DecodedImageFrame,
  InterpolationMethod,
  ResolvedTheme,
  SampleType,
  ViewMode
} from '../../shared/types';
import { FRAGMENT_SHADER_SOURCE, VERTEX_SHADER_SOURCE } from './shaders';

export interface RenderSlotInput {
  frame: DecodedImageFrame | null;
  min: number;
  max: number;
}

export interface RenderViewportInput {
  zoom: number;
  panX: number;
  panY: number;
}

export interface RenderSceneInput {
  viewMode: ViewMode;
  compareLayout: CompareLayout;
  curtainSplit: number;
  interpolation: InterpolationMethod;
  theme?: ResolvedTheme;
  left: RenderSlotInput;
  right: RenderSlotInput;
  viewport: RenderViewportInput;
}

interface CachedSlotTexture {
  texture: WebGLTexture;
  frame: DecodedImageFrame;
  width: number;
  height: number;
  channels: 1 | 3 | 4;
  isFloat: boolean;
  sampleType?: SampleType;
}

interface CachedSlotFbo {
  fbo: WebGLFramebuffer;
  texture: WebGLTexture;
  frame: DecodedImageFrame;
  targetW: number;
  targetH: number;
  method: InterpolationMethod;
}

interface UniformLocations {
  tex: WebGLUniformLocation | null;
  viewportSize: WebGLUniformLocation | null;
  targetSize: WebGLUniformLocation | null;
  texSize: WebGLUniformLocation | null;
  zoom: WebGLUniformLocation | null;
  pan: WebGLUniformLocation | null;
  method: WebGLUniformLocation | null;
  min: WebGLUniformLocation | null;
  max: WebGLUniformLocation | null;
  bitDepth: WebGLUniformLocation | null;
  isFloat: WebGLUniformLocation | null;
  isGray: WebGLUniformLocation | null;
  hasAlpha: WebGLUniformLocation | null;
  rawPassthrough: WebGLUniformLocation | null;
  footprint: WebGLUniformLocation | null;
  isLightTheme: WebGLUniformLocation | null;
}

function isFloatFrame(frame: DecodedImageFrame): boolean {
  return (
    frame.sampleType === 'float16' ||
    frame.sampleType === 'float32' ||
    frame.data instanceof Float32Array
  );
}

function methodToInt(method: InterpolationMethod): number {
  switch (method) {
    case 'nearest':
      return 0;
    case 'bilinear':
      return 1;
    case 'bicubic':
      return 2;
    case 'box':
      return 3;
  }
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): { shader: WebGLShader | null; error?: string } {
  const shader = gl.createShader(type);
  if (!shader) {
    return { shader: null, error: 'Failed to allocate WebGLShader' };
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    return { shader: null, error: info };
  }
  return { shader };
}

export class WebGL2ImageRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext | null;
  private readonly floatBufferExt: boolean;
  private readonly maxTextureSize: number;

  private program: WebGLProgram | null = null;
  private uniforms: UniformLocations | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private shaderError: string | undefined;

  private cssWidth = 1;
  private cssHeight = 1;
  private dpr = 1;

  private slotTextures: Record<'left' | 'right', CachedSlotTexture | null> = {
    left: null,
    right: null
  };

  private slotFbos: Record<'left' | 'right', CachedSlotFbo | null> = {
    left: null,
    right: null
  };

  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      preserveDrawingBuffer: false
    });
    this.gl = gl;

    if (!gl) {
      this.floatBufferExt = false;
      this.maxTextureSize = 0;
      this.shaderError = 'WebGL2 context unavailable';
      return;
    }

    this.floatBufferExt = Boolean(gl.getExtension('EXT_color_buffer_float'));
    this.maxTextureSize = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || 4096;

    this.initPipeline(gl);

    if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      this.cssWidth = canvas.clientWidth;
      this.cssHeight = canvas.clientHeight;
    } else {
      this.cssWidth = Math.max(1, canvas.width);
      this.cssHeight = Math.max(1, canvas.height);
    }
  }

  private initPipeline(gl: WebGL2RenderingContext): void {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
    if (!vs.shader) {
      this.shaderError = `Vertex shader error: ${vs.error}`;
      return;
    }

    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
    if (!fs.shader) {
      gl.deleteShader(vs.shader);
      this.shaderError = `Fragment shader error: ${fs.error}`;
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs.shader);
      gl.deleteShader(fs.shader);
      this.shaderError = 'Failed to create WebGLProgram';
      return;
    }

    gl.attachShader(program, vs.shader);
    gl.attachShader(program, fs.shader);
    gl.linkProgram(program);

    gl.deleteShader(vs.shader);
    gl.deleteShader(fs.shader);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program) || 'Unknown program link error';
      gl.deleteProgram(program);
      this.shaderError = `Program link error: ${info}`;
      return;
    }

    this.program = program;
    this.uniforms = {
      tex: gl.getUniformLocation(program, 'u_tex'),
      viewportSize: gl.getUniformLocation(program, 'u_viewportSize'),
      targetSize: gl.getUniformLocation(program, 'u_targetSize'),
      texSize: gl.getUniformLocation(program, 'u_texSize'),
      zoom: gl.getUniformLocation(program, 'u_zoom'),
      pan: gl.getUniformLocation(program, 'u_pan'),
      method: gl.getUniformLocation(program, 'u_method'),
      min: gl.getUniformLocation(program, 'u_min'),
      max: gl.getUniformLocation(program, 'u_max'),
      bitDepth: gl.getUniformLocation(program, 'u_bitDepth'),
      isFloat: gl.getUniformLocation(program, 'u_isFloat'),
      isGray: gl.getUniformLocation(program, 'u_isGray'),
      hasAlpha: gl.getUniformLocation(program, 'u_hasAlpha'),
      rawPassthrough: gl.getUniformLocation(program, 'u_rawPassthrough'),
      footprint: gl.getUniformLocation(program, 'u_footprint'),
      isLightTheme: gl.getUniformLocation(program, 'u_isLightTheme')
    };

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) {
      if (vao) gl.deleteVertexArray(vao);
      if (vbo) gl.deleteBuffer(vbo);
      gl.deleteProgram(program);
      this.program = null;
      this.shaderError = 'Failed to allocate VAO/VBO';
      return;
    }

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const quadVerts = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    this.vao = vao;
    this.vbo = vbo;
  }

  isSupported(): boolean {
    return !this.disposed && Boolean(this.gl && this.program && this.vao);
  }

  getCapabilities(): { webgl2: boolean; floatBufferExt: boolean; maxTextureSize: number } {
    return {
      webgl2: Boolean(this.gl),
      floatBufferExt: this.floatBufferExt,
      maxTextureSize: this.maxTextureSize
    };
  }

  runSelfTest(): { shadersCompiled: boolean; floatBufferExt: boolean; error?: string } {
    const shadersCompiled = Boolean(this.gl && this.program && this.vao && !this.shaderError);
    return {
      shadersCompiled,
      floatBufferExt: this.floatBufferExt,
      ...(this.shaderError ? { error: this.shaderError } : {})
    };
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    this.dpr = Math.max(1, dpr);

    const devW = Math.max(1, Math.round(this.cssWidth * this.dpr));
    const devH = Math.max(1, Math.round(this.cssHeight * this.dpr));
    if (this.canvas.width !== devW || this.canvas.height !== devH) {
      this.canvas.width = devW;
      this.canvas.height = devH;
    }
  }

  private ensureSourceTexture(slot: 'left' | 'right', frame: DecodedImageFrame): WebGLTexture | null {
    const gl = this.gl;
    if (!gl) return null;

    const isFloat = isFloatFrame(frame);
    const cached = this.slotTextures[slot];
    if (
      cached &&
      cached.frame === frame &&
      cached.width === frame.width &&
      cached.height === frame.height &&
      cached.channels === frame.channels &&
      cached.isFloat === isFloat &&
      cached.sampleType === frame.sampleType
    ) {
      return cached.texture;
    }

    const texture = cached?.texture ?? gl.createTexture();
    if (!texture) return null;

    const { width, height, channels, bitDepth, data } = frame;
    const pixelCount = width * height;

    let floatData: Float32Array;
    let internalFormat: number;
    let format: number;

    if (channels === 1) {
      if (data instanceof Float32Array) {
        floatData =
          data.byteOffset === 0 && data.length === pixelCount
            ? data
            : new Float32Array(data.subarray(0, pixelCount));
      } else {
        floatData = new Float32Array(pixelCount);
        for (let i = 0; i < pixelCount; i++) {
          floatData[i] = data[i];
        }
      }
      internalFormat = gl.R32F;
      format = gl.RED;
    } else if (channels === 3) {
      const defaultAlpha = isFloat ? 1.0 : bitDepth === 16 ? 65535 : 255;
      floatData = new Float32Array(pixelCount * 4);
      for (let i = 0, j = 0; i < pixelCount; i++, j += 3) {
        const outIdx = i * 4;
        floatData[outIdx] = data[j];
        floatData[outIdx + 1] = data[j + 1];
        floatData[outIdx + 2] = data[j + 2];
        floatData[outIdx + 3] = defaultAlpha;
      }
      internalFormat = gl.RGBA32F;
      format = gl.RGBA;
    } else {
      floatData = new Float32Array(pixelCount * 4);
      for (let i = 0; i < floatData.length; i++) {
        floatData[i] = data[i];
      }
      internalFormat = gl.RGBA32F;
      format = gl.RGBA;
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, gl.FLOAT, floatData);
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.slotTextures[slot] = {
      texture,
      frame,
      width,
      height,
      channels,
      isFloat,
      sampleType: frame.sampleType
    };

    return texture;
  }

  private ensureAlignedStage(
    slot: 'left' | 'right',
    frame: DecodedImageFrame,
    sourceTex: WebGLTexture,
    targetW: number,
    targetH: number,
    method: InterpolationMethod
  ): { texture: WebGLTexture; stageW: number; stageH: number } {
    const gl = this.gl;
    if (
      !gl ||
      !this.program ||
      !this.uniforms ||
      !this.vao ||
      (frame.width === targetW && frame.height === targetH) ||
      !this.floatBufferExt ||
      targetW > this.maxTextureSize ||
      targetH > this.maxTextureSize
    ) {
      return { texture: sourceTex, stageW: frame.width, stageH: frame.height };
    }

    const existing = this.slotFbos[slot];
    if (
      existing &&
      existing.frame === frame &&
      existing.targetW === targetW &&
      existing.targetH === targetH &&
      existing.method === method
    ) {
      return { texture: existing.texture, stageW: targetW, stageH: targetH };
    }

    let fbo = existing?.fbo ?? null;
    let fboTex = existing?.texture ?? null;
    const needsAlloc = !existing || existing.targetW !== targetW || existing.targetH !== targetH;

    if (!fbo) {
      fbo = gl.createFramebuffer();
    }
    if (!fboTex) {
      fboTex = gl.createTexture();
    }
    if (!fbo || !fboTex) {
      if (fbo && !existing?.fbo) gl.deleteFramebuffer(fbo);
      if (fboTex && !existing?.texture) gl.deleteTexture(fboTex);
      return { texture: sourceTex, stageW: frame.width, stageH: frame.height };
    }

    if (needsAlloc) {
      gl.bindTexture(gl.TEXTURE_2D, fboTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, targetW, targetH, 0, gl.RGBA, gl.FLOAT, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    }

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return { texture: sourceTex, stageW: frame.width, stageH: frame.height };
    }

    // Stage 1: raw passthrough resample into RGBA32F FBO
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, targetW, targetH);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sourceTex);

    const isFloat = isFloatFrame(frame);
    const u = this.uniforms;
    gl.uniform1i(u.tex, 0);
    gl.uniform2f(u.viewportSize, targetW, targetH);
    gl.uniform2f(u.targetSize, targetW, targetH);
    gl.uniform2i(u.texSize, frame.width, frame.height);
    gl.uniform1f(u.zoom, 1.0);
    gl.uniform2f(u.pan, 0.0, 0.0);
    gl.uniform1i(u.method, methodToInt(method));
    gl.uniform1f(
      u.min,
      isFloat ? (Number.isFinite(frame.actualMin) ? frame.actualMin : 0) : 0.0
    );
    gl.uniform1f(
      u.max,
      isFloat
        ? Number.isFinite(frame.actualMax)
          ? frame.actualMax
          : 1
        : frame.bitDepth === 16
          ? 65535.0
          : 255.0
    );
    gl.uniform1i(u.bitDepth, frame.bitDepth);
    gl.uniform1i(u.isFloat, isFloat ? 1 : 0);
    gl.uniform1i(u.isGray, frame.channels === 1 ? 1 : 0);
    gl.uniform1i(u.hasAlpha, frame.channels === 4 ? 1 : 0);
    gl.uniform1i(u.rawPassthrough, 1);
    gl.uniform2f(u.footprint, frame.width / targetW, frame.height / targetH);
    gl.uniform1i(u.isLightTheme, 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.slotFbos[slot] = {
      fbo,
      texture: fboTex,
      frame,
      targetW,
      targetH,
      method
    };

    return { texture: fboTex, stageW: targetW, stageH: targetH };
  }

  private drawDisplayPass(
    slot: 'left' | 'right',
    slotInput: RenderSlotInput,
    targetW: number,
    targetH: number,
    viewportCssW: number,
    viewportCssH: number,
    vpDevX: number,
    vpDevY: number,
    vpDevW: number,
    vpDevH: number,
    scDevX: number,
    scDevY: number,
    scDevW: number,
    scDevH: number,
    scene: RenderSceneInput
  ): void {
    const gl = this.gl;
    if (!gl || !this.program || !this.uniforms || !this.vao || !slotInput.frame) return;
    if (
      vpDevW <= 0 ||
      vpDevH <= 0 ||
      scDevW <= 0 ||
      scDevH <= 0 ||
      viewportCssW <= 0 ||
      viewportCssH <= 0
    ) {
      return;
    }

    const frame = slotInput.frame;
    const sourceTex = this.ensureSourceTexture(slot, frame);
    if (!sourceTex) return;

    const stage = this.ensureAlignedStage(
      slot,
      frame,
      sourceTex,
      targetW,
      targetH,
      scene.interpolation
    );

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(vpDevX, vpDevY, vpDevW, vpDevH);
    gl.scissor(scDevX, scDevY, scDevW, scDevH);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, stage.texture);

    const zoom = Math.max(scene.viewport.zoom, 1e-4);
    const isFloat = isFloatFrame(frame);
    const u = this.uniforms;
    gl.uniform1i(u.tex, 0);
    gl.uniform2f(u.viewportSize, viewportCssW, viewportCssH);
    gl.uniform2f(u.targetSize, targetW, targetH);
    gl.uniform2i(u.texSize, stage.stageW, stage.stageH);
    gl.uniform1f(u.zoom, zoom);
    gl.uniform2f(u.pan, scene.viewport.panX, scene.viewport.panY);
    gl.uniform1i(u.method, methodToInt(scene.interpolation));
    gl.uniform1f(u.min, slotInput.min);
    gl.uniform1f(u.max, slotInput.max);
    gl.uniform1i(u.bitDepth, frame.bitDepth);
    gl.uniform1i(u.isFloat, isFloat ? 1 : 0);
    gl.uniform1i(u.isGray, frame.channels === 1 ? 1 : 0);
    gl.uniform1i(u.hasAlpha, frame.channels === 4 ? 1 : 0);
    gl.uniform1i(u.rawPassthrough, 0);
    gl.uniform2f(
      u.footprint,
      stage.stageW / (targetW * zoom),
      stage.stageH / (targetH * zoom)
    );
    gl.uniform1i(u.isLightTheme, scene.theme === 'light' ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  render(scene: RenderSceneInput): void {
    if (!this.isSupported() || !this.gl) return;
    const gl = this.gl;

    const canvasW = this.canvas.width;
    const canvasH = this.canvas.height;
    const cssW = this.cssWidth;
    const cssH = this.cssHeight;
    const dpr = this.dpr;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, canvasW, canvasH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const leftFrame = scene.left.frame;
    const rightFrame = scene.right.frame;

    if (scene.viewMode === 'single') {
      if (!leftFrame) return;
      gl.enable(gl.SCISSOR_TEST);
      this.drawDisplayPass(
        'left',
        scene.left,
        leftFrame.width,
        leftFrame.height,
        cssW,
        cssH,
        0,
        0,
        canvasW,
        canvasH,
        0,
        0,
        canvasW,
        canvasH,
        scene
      );
      gl.disable(gl.SCISSOR_TEST);
      return;
    }

    // Compare mode
    if (!leftFrame && !rightFrame) return;

    const targetW =
      leftFrame && rightFrame
        ? Math.max(leftFrame.width, rightFrame.width)
        : (leftFrame ?? rightFrame)!.width;
    const targetH =
      leftFrame && rightFrame
        ? Math.max(leftFrame.height, rightFrame.height)
        : (leftFrame ?? rightFrame)!.height;

    gl.enable(gl.SCISSOR_TEST);

    if (scene.compareLayout === 'side-by-side') {
      const halfCssW = Math.floor(cssW / 2);
      const halfDevW = Math.round(halfCssW * dpr);
      const rightCssW = cssW - halfCssW;
      const rightDevW = canvasW - halfDevW;

      if (leftFrame) {
        this.drawDisplayPass(
          'left',
          scene.left,
          targetW,
          targetH,
          halfCssW,
          cssH,
          0,
          0,
          halfDevW,
          canvasH,
          0,
          0,
          halfDevW,
          canvasH,
          scene
        );
      }
      if (rightFrame) {
        this.drawDisplayPass(
          'right',
          scene.right,
          targetW,
          targetH,
          rightCssW,
          cssH,
          halfDevW,
          0,
          rightDevW,
          canvasH,
          halfDevW,
          0,
          rightDevW,
          canvasH,
          scene
        );
      }
    } else {
      const clampedSplit = Math.max(0, Math.min(1, scene.curtainSplit));
      const splitDevX = Math.round(clampedSplit * canvasW);

      // Curtain mode: both sides render into the FULL canvas viewport so they overlap pixel-for-pixel;
      // only gl.scissor clips each side's reveal region.
      if (leftFrame && splitDevX > 0) {
        this.drawDisplayPass(
          'left',
          scene.left,
          targetW,
          targetH,
          cssW,
          cssH,
          0,
          0,
          canvasW,
          canvasH,
          0,
          0,
          splitDevX,
          canvasH,
          scene
        );
      }
      if (rightFrame && canvasW - splitDevX > 0) {
        this.drawDisplayPass(
          'right',
          scene.right,
          targetW,
          targetH,
          cssW,
          cssH,
          0,
          0,
          canvasW,
          canvasH,
          splitDevX,
          0,
          canvasW - splitDevX,
          canvasH,
          scene
        );
      }
    }

    gl.disable(gl.SCISSOR_TEST);
  }

  /**
   * Self-test verifying that curtain mode overlaps both images pixel-for-pixel across
   * the full canvas rather than squashing/shifting them into split viewports.
   */
  verifyCurtainOverlap(): { ok: boolean; detail?: string } {
    if (!this.isSupported() || !this.gl) {
      return { ok: false, detail: 'WebGL2 renderer not initialized' };
    }
    const gl = this.gl;
    const prevCssW = this.cssWidth;
    const prevCssH = this.cssHeight;
    const prevDpr = this.dpr;

    const w = 64;
    const h = 64;
    const leftData = new Uint8Array(w * h * 3);
    const rightData = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3;
        leftData[i] = x * 4;
        rightData[i + 1] = x * 4;
      }
    }

    const leftFrame: DecodedImageFrame = {
      filePath: 'smoke-left.png',
      fileName: 'smoke-left.png',
      format: 'png',
      isRaw: false,
      width: w,
      height: h,
      channels: 3,
      colorModel: 'rgb',
      bitDepth: 8,
      data: leftData,
      actualMin: 0,
      actualMax: 252,
      frameIndex: 0,
      totalFrames: 1
    };

    const rightFrame: DecodedImageFrame = {
      ...leftFrame,
      filePath: 'smoke-right.png',
      fileName: 'smoke-right.png',
      data: rightData
    };

    try {
      this.resize(w, h, 1);

      // 1) Split at 25% (x=16): center pixel x=32 must show Right frame's x=32 => Green ~ 128, Red = 0
      this.render({
        viewMode: 'compare',
        compareLayout: 'curtain',
        curtainSplit: 0.25,
        interpolation: 'nearest',
        left: { frame: leftFrame, min: 0, max: 255 },
        right: { frame: rightFrame, min: 0, max: 255 },
        viewport: { zoom: 1, panX: 0, panY: 0 }
      });
      const pxRight = new Uint8Array(4);
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pxRight);
      if (pxRight[0] > 2 || Math.abs(pxRight[1] - 128) > 2) {
        return {
          ok: false,
          detail: `Curtain 0.25 readback at (32,32) expected ~(0,128,0), got (${pxRight[0]},${pxRight[1]},${pxRight[2]})`
        };
      }

      // 2) Split at 75% (x=48): center pixel x=32 must show Left frame's x=32 => Red ~ 128, Green = 0
      this.render({
        viewMode: 'compare',
        compareLayout: 'curtain',
        curtainSplit: 0.75,
        interpolation: 'nearest',
        left: { frame: leftFrame, min: 0, max: 255 },
        right: { frame: rightFrame, min: 0, max: 255 },
        viewport: { zoom: 1, panX: 0, panY: 0 }
      });
      const pxLeft = new Uint8Array(4);
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pxLeft);
      if (Math.abs(pxLeft[0] - 128) > 2 || pxLeft[1] > 2) {
        return {
          ok: false,
          detail: `Curtain 0.75 readback at (32,32) expected ~(128,0,0), got (${pxLeft[0]},${pxLeft[1]},${pxLeft[2]})`
        };
      }

      return { ok: true };
    } finally {
      this.resize(prevCssW, prevCssH, prevDpr);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const gl = this.gl;
    if (!gl) return;

    for (const key of ['left', 'right'] as const) {
      const texEntry = this.slotTextures[key];
      if (texEntry) {
        gl.deleteTexture(texEntry.texture);
        this.slotTextures[key] = null;
      }
      const fboEntry = this.slotFbos[key];
      if (fboEntry) {
        gl.deleteFramebuffer(fboEntry.fbo);
        gl.deleteTexture(fboEntry.texture);
        this.slotFbos[key] = null;
      }
    }

    if (this.vao) {
      gl.deleteVertexArray(this.vao);
      this.vao = null;
    }
    if (this.vbo) {
      gl.deleteBuffer(this.vbo);
      this.vbo = null;
    }
    if (this.program) {
      gl.deleteProgram(this.program);
      this.program = null;
    }
    this.uniforms = null;
  }
}

export const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_pos;
out vec2 v_viewportUV;

void main() {
  // a_pos in [-1, 1]^2: (-1, +1) is top-left of current viewport -> v_viewportUV = (0, 0)
  // (+1, -1) is bottom-right of current viewport -> v_viewportUV = (1, 1)
  v_viewportUV = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
precision highp sampler2D;

in vec2 v_viewportUV;
out vec4 fragColor;

uniform sampler2D u_tex;
uniform vec2 u_viewportSize;
uniform vec2 u_targetSize;
uniform ivec2 u_texSize;
uniform float u_zoom;
uniform vec2 u_pan;
uniform int u_method; // 0 = nearest, 1 = bilinear, 2 = bicubic, 3 = box
uniform float u_min;
uniform float u_max;
uniform int u_bitDepth;
uniform int u_isFloat;
uniform int u_isGray;
uniform int u_hasAlpha;
uniform int u_rawPassthrough; // 1 = FBO raw float resample, 0 = display normalize + composite
uniform vec2 u_footprint;
uniform int u_isLightTheme;

vec4 sanitizeFloatSample(vec4 s) {
  if (u_isFloat == 0) {
    return s;
  }
  return vec4(
    (isnan(s.r) || isinf(s.r)) ? u_min : s.r,
    (isnan(s.g) || isinf(s.g)) ? u_min : s.g,
    (isnan(s.b) || isinf(s.b)) ? u_min : s.b,
    (isnan(s.a) || isinf(s.a)) ? 1.0 : s.a
  );
}

vec4 fetchClamped(ivec2 coord) {
  ivec2 c = clamp(coord, ivec2(0), u_texSize - 1);
  vec4 s = texelFetch(u_tex, c, 0);
  return (u_isFloat == 1) ? sanitizeFloatSample(s) : s;
}

vec4 sampleNearest(vec2 uv) {
  ivec2 coord = ivec2(floor(uv * vec2(u_texSize)));
  return fetchClamped(coord);
}

vec4 sampleBilinear(vec2 uv) {
  vec2 s = uv * vec2(u_texSize) - 0.5;
  ivec2 i0 = ivec2(floor(s));
  vec2 f = s - vec2(i0);

  vec4 p00 = fetchClamped(i0);
  vec4 p10 = fetchClamped(i0 + ivec2(1, 0));
  vec4 p01 = fetchClamped(i0 + ivec2(0, 1));
  vec4 p11 = fetchClamped(i0 + ivec2(1, 1));

  vec4 top = mix(p00, p10, f.x);
  vec4 bottom = mix(p01, p11, f.x);
  return mix(top, bottom, f.y);
}

vec4 catmullRomWeights(float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return vec4(
    -0.5 * t3 + t2 - 0.5 * t,
    1.5 * t3 - 2.5 * t2 + 1.0,
    -1.5 * t3 + 2.0 * t2 + 0.5 * t,
    0.5 * t3 - 0.5 * t2
  );
}

vec4 sampleBicubic(vec2 uv) {
  vec2 s = uv * vec2(u_texSize) - 0.5;
  ivec2 i0 = ivec2(floor(s));
  vec2 f = s - vec2(i0);

  vec4 wx = catmullRomWeights(f.x);
  vec4 wy = catmullRomWeights(f.y);

  vec4 sum = vec4(0.0);
  for (int dy = -1; dy <= 2; dy++) {
    vec4 rowSum = vec4(0.0);
    for (int dx = -1; dx <= 2; dx++) {
      rowSum += wx[dx + 1] * fetchClamped(i0 + ivec2(dx, dy));
    }
    sum += wy[dy + 1] * rowSum;
  }

  if (u_isFloat == 1) {
    return sum;
  }
  float maxVal = (u_bitDepth == 16) ? 65535.0 : 255.0;
  return clamp(sum, vec4(0.0), vec4(maxVal));
}

vec4 sampleBox(vec2 uv, vec2 footprint) {
  vec2 f = max(footprint, vec2(1e-5));
  vec2 pos = uv * vec2(u_texSize);
  vec2 bMin = pos - 0.5 * f;
  vec2 bMax = pos + 0.5 * f;

  int ix0 = int(floor(bMin.x));
  int ix1 = int(floor(max(bMin.x, bMax.x - 1e-6)));
  int iy0 = int(floor(bMin.y));
  int iy1 = int(floor(max(bMin.y, bMax.y - 1e-6)));

  int spanX = max(1, ix1 - ix0 + 1);
  int spanY = max(1, iy1 - iy0 + 1);

  int stepX = max(1, (spanX + 15) / 16);
  int stepY = max(1, (spanY + 15) / 16);
  int countX = (spanX + stepX - 1) / stepX;
  int countY = (spanY + stepY - 1) / stepY;

  vec4 acc = vec4(0.0);
  float totalW = 0.0;

  for (int sy = 0; sy < 16; sy++) {
    if (sy >= countY) break;
    int iy = iy0 + sy * stepY;
    float yEnd = float(min(iy + stepY, iy1 + 1));
    float wy = max(0.0, min(bMax.y, yEnd) - max(bMin.y, float(iy)));
    if (wy <= 0.0) continue;
    int sampleY = min(iy + (stepY - 1) / 2, iy1);

    for (int sx = 0; sx < 16; sx++) {
      if (sx >= countX) break;
      int ix = ix0 + sx * stepX;
      float xEnd = float(min(ix + stepX, ix1 + 1));
      float wx = max(0.0, min(bMax.x, xEnd) - max(bMin.x, float(ix)));
      if (wx <= 0.0) continue;
      int sampleX = min(ix + (stepX - 1) / 2, ix1);

      float w = wx * wy;
      acc += w * fetchClamped(ivec2(sampleX, sampleY));
      totalW += w;
    }
  }

  if (totalW <= 0.0) {
    return sampleNearest(uv);
  }
  return acc / totalW;
}

vec4 sampleByMethod(vec2 uv) {
  if (u_method == 0) {
    return sampleNearest(uv);
  } else if (u_method == 1) {
    return sampleBilinear(uv);
  } else if (u_method == 2) {
    return sampleBicubic(uv);
  }
  return sampleBox(uv, u_footprint);
}

void main() {
  if (u_rawPassthrough == 1) {
    // Stage 1 offscreen FBO resample: gl_FragCoord.xy spans [0.5, W_T-0.5] x [0.5, H_T-0.5]
    // so texel row 0 in the FBO stores top-down image row 0.
    vec2 uv = gl_FragCoord.xy / u_targetSize;
    fragColor = sampleByMethod(uv);
    return;
  }

  // Stage 2 viewport display: c is top-down CSS coordinates within current sub-viewport
  vec2 c = v_viewportUV * u_viewportSize;
  vec2 t = (c - (u_viewportSize * 0.5 + u_pan)) / u_zoom + u_targetSize * 0.5;

  if (t.x < 0.0 || t.x >= u_targetSize.x || t.y < 0.0 || t.y >= u_targetSize.y) {
    fragColor = vec4(0.0, 0.0, 0.0, 0.0);
    return;
  }

  vec2 uv = t / u_targetSize;
  vec4 raw = sampleByMethod(uv);

  vec3 normRGB;
  if (u_isFloat == 1) {
    float denom = max(u_max - u_min, 1e-12);
    normRGB = clamp((raw.rgb - vec3(u_min)) / denom, 0.0, 1.0);
  } else if (u_bitDepth == 16) {
    float denom = max(u_max - u_min, 1.0);
    normRGB = clamp((raw.rgb - vec3(u_min)) / denom, 0.0, 1.0);
  } else {
    normRGB = clamp(raw.rgb / 255.0, 0.0, 1.0);
  }

  if (u_isGray == 1) {
    normRGB = vec3(normRGB.r);
  }

  if (u_hasAlpha == 1) {
    float alpha;
    if (u_isFloat == 1) {
      alpha = clamp(raw.a, 0.0, 1.0);
    } else {
      float maxAlpha = (u_bitDepth == 16) ? 65535.0 : 255.0;
      alpha = clamp(raw.a / maxAlpha, 0.0, 1.0);
    }
    ivec2 tile = ivec2(floor(gl_FragCoord.xy / 8.0));
    bool even = ((tile.x + tile.y) & 1) == 0;
    vec3 checkerA = (u_isLightTheme == 1)
      ? vec3(229.0 / 255.0, 231.0 / 255.0, 235.0 / 255.0)
      : vec3(30.0 / 255.0, 33.0 / 255.0, 40.0 / 255.0);
    vec3 checkerB = (u_isLightTheme == 1)
      ? vec3(243.0 / 255.0, 244.0 / 255.0, 246.0 / 255.0)
      : vec3(38.0 / 255.0, 42.0 / 255.0, 51.0 / 255.0);
    vec3 checker = even ? checkerA : checkerB;
    normRGB = mix(checker, normRGB, alpha);
  }

  fragColor = vec4(normRGB, 1.0);
}
`;

export const RESAMPLE_FRAGMENT_SHADER_SOURCE = FRAGMENT_SHADER_SOURCE;

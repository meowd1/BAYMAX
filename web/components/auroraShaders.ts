import type { OrbVisualState } from "@/lib/protocol";

export const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAG_SRC = `
precision mediump float;
varying vec2 vUv;

uniform float uTime;
uniform vec2 uResolution;
uniform float uLevel;
uniform float uMicLevel;
uniform float uState;
uniform float uIntensity;
uniform float uTheme;
uniform int uOctaves;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.82, -0.57, 0.57, 0.82);
  for (int i = 0; i < 4; i++) {
    if (i >= uOctaves) break;
    v += a * noise(p);
    p = rot * p * 2.04 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);

  float stars = 0.0;
  if (uTheme < 0.5 && uv.y > 0.35) {
    vec2 starGrid = floor(vec2(uv.x * 85.0 * aspect, uv.y * 85.0));
    float s = hash(starGrid);
    if (s > 0.986) {
      vec2 cell = fract(vec2(uv.x * 85.0 * aspect, uv.y * 85.0)) - 0.5;
      float d = length(cell);
      float twinkle = 0.55 + 0.45 * sin(uTime * (1.5 + fract(s * 91.7) * 2.5) + s * 60.0);
      stars = smoothstep(0.22, 0.02, d) * twinkle * smoothstep(0.35, 0.88, uv.y) * 0.65;
    }
  }

  float speed = 0.14 + 0.16 * uLevel + (abs(uState - 2.0) < 0.5 ? 0.08 : 0.0);
  float t = uTime * speed;
  float warp = fbm(vec2(p.x * 1.35 + t * 0.45, p.y * 0.9 - t * 0.2));
  float fold = fbm(vec2(p.x * 2.3 - t * 0.35 + warp * 1.4, p.y * 1.1 + t * 0.25));

  float rays = noise(vec2(p.x * 26.0 + warp * 4.5 + uLevel * 1.2, uv.y * 1.6 - t * 0.8));
  rays = mix(0.65, 1.35, pow(rays, 1.3));

  float bottomEdge = mix(0.42, 0.30, clamp(uLevel + (abs(uState - 3.0) < 0.5 ? 0.45 : 0.0), 0.0, 1.0));
  bottomEdge += (fold - 0.5) * 0.18 + uMicLevel * 0.04 * sin(p.x * 6.0 + uTime * 3.0);

  float heightMask = smoothstep(bottomEdge - 0.04, bottomEdge + 0.07, uv.y)
                   * smoothstep(1.03, 0.58, uv.y);

  float lowerFringe = exp(-max(0.0, uv.y - bottomEdge) * 9.5)
                    * smoothstep(bottomEdge - 0.03, bottomEdge + 0.03, uv.y);
  float curtainMask = clamp((heightMask * (0.55 + 0.85 * fold) + lowerFringe * 0.7) * rays, 0.0, 1.4);

  vec3 cTeal = vec3(0.18, 0.90, 0.77);
  vec3 cMint = vec3(0.49, 1.00, 0.83);
  vec3 cCyan = vec3(0.21, 0.78, 1.00);
  vec3 cBlue = vec3(0.30, 0.49, 1.00);
  vec3 cViolet = vec3(0.54, 0.49, 1.00);
  vec3 cAmber = vec3(0.95, 0.71, 0.42);

  float upperMix = smoothstep(bottomEdge + 0.08, 0.92, uv.y);
  vec3 col = mix(cTeal, cCyan, clamp(fold * 1.15, 0.0, 1.0));
  col = mix(col, cMint, lowerFringe * 0.75);
  col = mix(col, cBlue, smoothstep(0.3, 0.85, warp) * 0.55);
  col = mix(col, cViolet, upperMix * 0.42);

  if (abs(uState - 2.0) < 0.5) {
    col = mix(col, cBlue * 0.95 + cCyan * 0.25, 0.65);
  } else if (abs(uState - 4.0) < 0.5) {
    col = mix(col, cCyan, 0.6);
  } else if (abs(uState - 1.0) < 0.5) {
    col = mix(col, cTeal, 0.55 + 0.25 * uMicLevel);
  } else if (uState > 5.5) {
    col = mix(col, cAmber, 0.7);
  }

  float orbDist = length(vec2((uv.x - 0.5) * aspect, (uv.y - 0.46) * 1.15));
  float orbReflect = exp(-orbDist * orbDist * 9.5) * (0.14 + 0.28 * uLevel + 0.14 * uMicLevel);

  float totalAlpha = (curtainMask * 0.52 + orbReflect) * uIntensity;
  vec3 finalRgb = col * totalAlpha + vec3(0.88, 0.94, 1.0) * stars;

  if (uTheme > 0.5) {
    float lum = clamp(totalAlpha * 0.36, 0.0, 0.32);
    gl_FragColor = vec4(mix(vec3(0.92, 0.96, 0.97), col, 0.55), lum);
    return;
  }

  gl_FragColor = vec4(finalRgb, clamp(totalAlpha + stars, 0.0, 0.92));
}
`;

export function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  src: string
): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export function stateToCode(state: OrbVisualState, seeing: boolean, alarmRinging: boolean): number {
  if (alarmRinging || state === "error") return 6;
  if (state === "speaking") return 3;
  if (seeing) return 4;
  if (state === "thinking") return 2;
  if (state === "listening") return 1;
  if (state === "resting" || state === "disconnected") return 5;
  return 0;
}

export function stateTargetIntensity(
  state: OrbVisualState,
  seeing: boolean,
  alarmRinging: boolean,
  audioLevel: number,
  micLevel: number
): number {
  if (alarmRinging || state === "error") return 0.92;
  if (state === "speaking") return 0.72 + Math.min(1, audioLevel) * 0.48;
  if (state === "listening") return 0.46 + Math.min(1, micLevel) * 0.4;
  if (state === "thinking") return 0.58;
  if (seeing) return 0.62;
  if (state === "idle") return 0.34;
  return 0.06;
}

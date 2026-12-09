"use client";

import { useEffect, useRef, useState } from "react";
import type { OrbVisualState } from "@/lib/protocol";
import type { BaymaxTheme } from "@/lib/useTheme";

export interface AuroraGLProps {
  state: OrbVisualState;
  audioLevel: number;
  micLevel: number;
  seeing: boolean;
  guiding: boolean;
  blackScreen: boolean;
  alarmRinging?: boolean;
  theme?: BaymaxTheme;
  onFallbackToCss?: (fallback: boolean) => void;
}

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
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

  // Subtle twinkling night stars in upper sky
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

  // Domain-warped curtain folds across upper 60% of viewport
  float speed = 0.14 + 0.16 * uLevel + (abs(uState - 2.0) < 0.5 ? 0.08 : 0.0);
  float t = uTime * speed;
  float warp = fbm(vec2(p.x * 1.35 + t * 0.45, p.y * 0.9 - t * 0.2));
  float fold = fbm(vec2(p.x * 2.3 - t * 0.35 + warp * 1.4, p.y * 1.1 + t * 0.25));

  // Fine vertical ray striations (stretched in Y, dense in X)
  float rays = noise(vec2(p.x * 26.0 + warp * 4.5 + uLevel * 1.2, uv.y * 1.6 - t * 0.8));
  rays = mix(0.65, 1.35, pow(rays, 1.3));

  // Narrower curtain band when listening, full-height when speaking
  float bottomEdge = mix(0.42, 0.30, clamp(uLevel + (abs(uState - 3.0) < 0.5 ? 0.45 : 0.0), 0.0, 1.0));
  bottomEdge += (fold - 0.5) * 0.18 + uMicLevel * 0.04 * sin(p.x * 6.0 + uTime * 3.0);

  float heightMask = smoothstep(bottomEdge - 0.04, bottomEdge + 0.07, uv.y)
                   * smoothstep(1.03, 0.58, uv.y);

  // Crisp brighter lower fringe fading upward
  float lowerFringe = exp(-max(0.0, uv.y - bottomEdge) * 9.5)
                    * smoothstep(bottomEdge - 0.03, bottomEdge + 0.03, uv.y);
  float curtainMask = clamp((heightMask * (0.55 + 0.85 * fold) + lowerFringe * 0.7) * rays, 0.0, 1.4);

  // Palette colors
  vec3 cTeal = vec3(0.18, 0.90, 0.77);    // #2EE6C5
  vec3 cMint = vec3(0.49, 1.00, 0.83);    // #7CFFD4
  vec3 cCyan = vec3(0.21, 0.78, 1.00);    // #35C8FF
  vec3 cBlue = vec3(0.30, 0.49, 1.00);    // #4D7CFF
  vec3 cViolet = vec3(0.54, 0.49, 1.00);  // #8A7CFF (sparingly top rim)
  vec3 cAmber = vec3(0.95, 0.71, 0.42);   // alarm/alert warm cue

  float upperMix = smoothstep(bottomEdge + 0.08, 0.92, uv.y);
  vec3 col = mix(cTeal, cCyan, clamp(fold * 1.15, 0.0, 1.0));
  col = mix(col, cMint, lowerFringe * 0.75);
  col = mix(col, cBlue, smoothstep(0.3, 0.85, warp) * 0.55);
  col = mix(col, cViolet, upperMix * 0.42);

  // State tint modulation: thinking -> cool blue, seeing -> cyan, alarm/error -> amber
  if (abs(uState - 2.0) < 0.5) {
    col = mix(col, cBlue * 0.95 + cCyan * 0.25, 0.65);
  } else if (abs(uState - 4.0) < 0.5) {
    col = mix(col, cCyan, 0.6);
  } else if (abs(uState - 1.0) < 0.5) {
    col = mix(col, cTeal, 0.55 + 0.25 * uMicLevel);
  } else if (uState > 5.5) {
    col = mix(col, cAmber, 0.7);
  }

  // Soft reflected aura beneath/around the Orb center (0.5, 0.46)
  float orbDist = length(vec2((uv.x - 0.5) * aspect, (uv.y - 0.46) * 1.15));
  float orbReflect = exp(-orbDist * orbDist * 9.5) * (0.14 + 0.28 * uLevel + 0.14 * uMicLevel);

  float totalAlpha = (curtainMask * 0.52 + orbReflect) * uIntensity;
  vec3 finalRgb = col * totalAlpha + vec3(0.88, 0.94, 1.0) * stars;

  // Light theme uses softer low-saturation pastel curtains cleanly over #FAFAF8
  if (uTheme > 0.5) {
    float lum = clamp(totalAlpha * 0.36, 0.0, 0.32);
    gl_FragColor = vec4(mix(vec3(0.92, 0.96, 0.97), col, 0.55), lum);
    return;
  }

  gl_FragColor = vec4(finalRgb, clamp(totalAlpha + stars, 0.0, 0.92));
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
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

function stateToCode(state: OrbVisualState, seeing: boolean, alarmRinging: boolean): number {
  if (alarmRinging || state === "error") return 6;
  if (state === "speaking") return 3;
  if (seeing) return 4;
  if (state === "thinking") return 2;
  if (state === "listening") return 1;
  if (state === "resting" || state === "disconnected") return 5;
  return 0;
}

function stateTargetIntensity(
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

/**
 * Full-viewport WebGL aurora curtains behind the BAYMAX orb.
 * Auto-degrades render resolution -> noise octaves -> CSS Aurora fallback if frame times exceed 24ms.
 */
export function AuroraGL({
  state,
  audioLevel,
  micLevel,
  seeing,
  guiding,
  blackScreen,
  alarmRinging = false,
  theme = "night",
  onFallbackToCss,
}: AuroraGLProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onFallbackRef = useRef(onFallbackToCss);
  useEffect(() => {
    onFallbackRef.current = onFallbackToCss;
  }, [onFallbackToCss]);

  const [useCssFallback, setUseCssFallback] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  const mode = (process.env.NEXT_PUBLIC_AURORA_MODE || "auto").toLowerCase();
  const auroraEnabled =
    (process.env.NEXT_PUBLIC_AURORA_ENABLED || "true").toLowerCase() !== "false" && mode !== "off";

  const suppressed = !auroraEnabled || blackScreen || guiding;

  // Track live props in refs so RAF loop never tears down/recompiles shaders on every audio tick
  const liveRef = useRef({
    state,
    audioLevel,
    micLevel,
    seeing,
    alarmRinging,
    theme,
    reducedMotion,
    suppressed,
  });
  useEffect(() => {
    liveRef.current = {
      state,
      audioLevel,
      micLevel,
      seeing,
      alarmRinging,
      theme,
      reducedMotion,
      suppressed,
    };
  }, [state, audioLevel, micLevel, seeing, alarmRinging, theme, reducedMotion, suppressed]);

  useEffect(() => {
    onFallbackRef.current?.(useCssFallback || contextLost || mode === "css");
  }, [contextLost, mode, useCssFallback]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (suppressed || useCssFallback || mode === "css" || typeof window === "undefined") {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      queueMicrotask(() => setUseCssFallback(true));
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let program: WebGLProgram | null = null;
    let buf: WebGLBuffer | null = null;
    let uniforms: {
      uTime: WebGLUniformLocation | null;
      uResolution: WebGLUniformLocation | null;
      uLevel: WebGLUniformLocation | null;
      uMicLevel: WebGLUniformLocation | null;
      uState: WebGLUniformLocation | null;
      uIntensity: WebGLUniformLocation | null;
      uTheme: WebGLUniformLocation | null;
      uOctaves: WebGLUniformLocation | null;
    } | null = null;
    let degradeStage = 0; // 0: scale 0.5/4 octaves -> 1: scale 0.35 -> 2: 2 octaves -> 3: CSS fallback

    const initPipeline = (): boolean => {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      if (!vs || !fs) return false;

      const prog = gl.createProgram();
      if (!prog) return false;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return false;
      }

      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW
      );
      const loc = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      gl.useProgram(prog);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      program = prog;
      buf = vbo;
      uniforms = {
        uTime: gl.getUniformLocation(prog, "uTime"),
        uResolution: gl.getUniformLocation(prog, "uResolution"),
        uLevel: gl.getUniformLocation(prog, "uLevel"),
        uMicLevel: gl.getUniformLocation(prog, "uMicLevel"),
        uState: gl.getUniformLocation(prog, "uState"),
        uIntensity: gl.getUniformLocation(prog, "uIntensity"),
        uTheme: gl.getUniformLocation(prog, "uTheme"),
        uOctaves: gl.getUniformLocation(prog, "uOctaves"),
      };
      return true;
    };

    if (!initPipeline()) {
      queueMicrotask(() => setUseCssFallback(true));
      return;
    }

    const maxDpr = Math.max(1, Math.min(2, Number(process.env.NEXT_PUBLIC_AURORA_MAX_DPR || 1.5)));
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const scale = degradeStage >= 1 ? 0.35 : 0.5;
      const w = Math.max(160, Math.round(window.innerWidth * dpr * scale));
      const h = Math.max(160, Math.round(window.innerHeight * dpr * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      if (initPipeline()) {
        resize();
        setContextLost(false);
      } else {
        setUseCssFallback(true);
      }
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    let smoothLevel = 0;
    let smoothMic = 0;
    let smoothIntensity = 0.2;
    let smoothTheme = liveRef.current.theme === "light" ? 1 : 0;
    let lastDrawTs = performance.now();
    let windowStart = lastDrawTs;
    let slowStreakMs = 0;
    let frameCount = 0;
    let frameDtSum = 0;
    const startEpoch = performance.now();

    const drawFrame = (now: number) => {
      if (cancelled || !program) return;
      if (document.hidden) {
        lastDrawTs = now;
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }

      const cur = liveRef.current;
      const isCalm =
        cur.state === "idle" || cur.state === "resting" || cur.state === "disconnected";
      const minStepMs = isCalm ? 33.3 : 16.0; // Cap idle to ~30 fps, active up to 50-60 fps
      const elapsedSinceDraw = now - lastDrawTs;
      if (elapsedSinceDraw < minStepMs && !cur.reducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }

      if (!isCalm && !cur.reducedMotion && elapsedSinceDraw > 0 && elapsedSinceDraw < 400) {
        frameCount += 1;
        frameDtSum += elapsedSinceDraw;
        if (now - windowStart >= 500) {
          const avgDt = frameCount > 0 ? frameDtSum / frameCount : 16;
          if (avgDt > 24) {
            slowStreakMs += now - windowStart;
            if (slowStreakMs >= 2000) {
              degradeStage += 1;
              slowStreakMs = 0;
              if (degradeStage === 1) {
                resize();
              } else if (degradeStage >= 3) {
                setUseCssFallback(true);
                return;
              }
            }
          } else {
            slowStreakMs = 0;
          }
          windowStart = now;
          frameCount = 0;
          frameDtSum = 0;
        }
      }
      lastDrawTs = now;

      const dtFactor = Math.min(1, Math.max(0.05, elapsedSinceDraw / 350));
      smoothLevel += (cur.audioLevel - smoothLevel) * dtFactor;
      smoothMic += (cur.micLevel - smoothMic) * dtFactor;
      const targetInt = stateTargetIntensity(
        cur.state,
        cur.seeing,
        cur.alarmRinging,
        smoothLevel,
        smoothMic
      );
      smoothIntensity += (targetInt - smoothIntensity) * dtFactor;
      const targetTheme = cur.theme === "light" ? 1 : 0;
      smoothTheme += (targetTheme - smoothTheme) * dtFactor;

      const octaves = degradeStage >= 2 ? 2 : 4;
      const stateCode = stateToCode(cur.state, cur.seeing, cur.alarmRinging);
      const tSec = cur.reducedMotion ? 4.0 : (now - startEpoch) / 1000;

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (uniforms) {
        gl.uniform1f(uniforms.uTime, tSec);
        gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
        gl.uniform1f(uniforms.uLevel, smoothLevel);
        gl.uniform1f(uniforms.uMicLevel, smoothMic);
        gl.uniform1f(uniforms.uState, stateCode);
        gl.uniform1f(uniforms.uIntensity, smoothIntensity);
        gl.uniform1f(uniforms.uTheme, smoothTheme);
        gl.uniform1i(uniforms.uOctaves, octaves);
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (!cur.reducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      if (buf) gl.deleteBuffer(buf);
      if (program) gl.deleteProgram(program);
    };
  }, [mode, suppressed, useCssFallback]);

  if (suppressed || useCssFallback || contextLost || mode === "css") {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
      style={{
        mixBlendMode: theme === "light" ? "normal" : "screen",
        transition: "opacity 450ms ease",
      }}
    />
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import type { OrbVisualState } from "@/lib/protocol";
import type { BaymaxTheme } from "@/lib/useTheme";
import {
  FRAG_SRC,
  VERT_SRC,
  compileShader,
  stateTargetIntensity,
  stateToCode,
} from "./auroraShaders";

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

interface UniformSet {
  uTime: WebGLUniformLocation | null;
  uResolution: WebGLUniformLocation | null;
  uLevel: WebGLUniformLocation | null;
  uMicLevel: WebGLUniformLocation | null;
  uState: WebGLUniformLocation | null;
  uIntensity: WebGLUniformLocation | null;
  uTheme: WebGLUniformLocation | null;
  uOctaves: WebGLUniformLocation | null;
}

interface LiveProps {
  state: OrbVisualState;
  audioLevel: number;
  micLevel: number;
  seeing: boolean;
  alarmRinging: boolean;
  theme: BaymaxTheme;
  reducedMotion: boolean;
}

function setupWebGLPipeline(gl: WebGLRenderingContext): {
  program: WebGLProgram;
  buffer: WebGLBuffer | null;
  uniforms: UniformSet;
} | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  return {
    program,
    buffer,
    uniforms: {
      uTime: gl.getUniformLocation(program, "uTime"),
      uResolution: gl.getUniformLocation(program, "uResolution"),
      uLevel: gl.getUniformLocation(program, "uLevel"),
      uMicLevel: gl.getUniformLocation(program, "uMicLevel"),
      uState: gl.getUniformLocation(program, "uState"),
      uIntensity: gl.getUniformLocation(program, "uIntensity"),
      uTheme: gl.getUniformLocation(program, "uTheme"),
      uOctaves: gl.getUniformLocation(program, "uOctaves"),
    },
  };
}

function sizeCanvasForStage(
  canvas: HTMLCanvasElement,
  gl: WebGLRenderingContext,
  stage: number
): void {
  const maxDpr = Math.max(1, Math.min(2, Number(process.env.NEXT_PUBLIC_AURORA_MAX_DPR || 1.5)));
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const scale = stage >= 1 ? 0.35 : 0.5;
  const w = Math.max(160, Math.round(window.innerWidth * dpr * scale));
  const h = Math.max(160, Math.round(window.innerHeight * dpr * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  gl.viewport(0, 0, canvas.width, canvas.height);
}

function drawAuroraStep(
  gl: WebGLRenderingContext,
  canvas: HTMLCanvasElement,
  uniforms: UniformSet,
  cur: LiveProps,
  smooth: { level: number; mic: number; intensity: number; theme: number },
  dtFactor: number,
  tSec: number,
  octaves: number
): void {
  smooth.level += (cur.audioLevel - smooth.level) * dtFactor;
  smooth.mic += (cur.micLevel - smooth.mic) * dtFactor;
  const targetInt = stateTargetIntensity(
    cur.state,
    cur.seeing,
    cur.alarmRinging,
    smooth.level,
    smooth.mic
  );
  smooth.intensity += (targetInt - smooth.intensity) * dtFactor;
  smooth.theme += ((cur.theme === "light" ? 1 : 0) - smooth.theme) * dtFactor;

  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform1f(uniforms.uTime, tSec);
  gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
  gl.uniform1f(uniforms.uLevel, smooth.level);
  gl.uniform1f(uniforms.uMicLevel, smooth.mic);
  gl.uniform1f(uniforms.uState, stateToCode(cur.state, cur.seeing, cur.alarmRinging));
  gl.uniform1f(uniforms.uIntensity, smooth.intensity);
  gl.uniform1f(uniforms.uTheme, smooth.theme);
  gl.uniform1i(uniforms.uOctaves, octaves);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

const CALM_AURORA_STATES = new Set<OrbVisualState>(["idle", "resting", "disconnected"]);

function createWebGlRenderRunner(
  canvas: HTMLCanvasElement,
  gl: WebGLRenderingContext,
  liveRef: { current: LiveProps },
  onContextLostState: (lost: boolean) => void,
  onCssFallback: () => void
): (() => void) | null {
  let pipe = setupWebGLPipeline(gl);
  if (!pipe) return null;

  let cancelled = false;
  let rafId = 0;
  let degradeStage = 0;
  const resize = () => sizeCanvasForStage(canvas, gl, degradeStage);
  resize();
  window.addEventListener("resize", resize);

  const onContextLost = (ev: Event) => {
    ev.preventDefault();
    onContextLostState(true);
  };
  const onContextRestored = () => {
    pipe = setupWebGLPipeline(gl);
    if (!pipe) {
      onCssFallback();
      return;
    }
    resize();
    onContextLostState(false);
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  const smooth = {
    level: 0,
    mic: 0,
    intensity: 0.2,
    theme: liveRef.current.theme === "light" ? 1 : 0,
  };
  let lastDrawTs = performance.now();
  let windowStart = lastDrawTs;
  let slowStreakMs = 0;
  let frameCount = 0;
  let frameDtSum = 0;
  const startEpoch = lastDrawTs;

  const trackPerf = (now: number, dt: number): boolean => {
    if (dt <= 0 || dt >= 400) return false;
    frameCount += 1;
    frameDtSum += dt;
    if (now - windowStart < 500) return false;
    const avgDt = frameCount > 0 ? frameDtSum / frameCount : 16;
    slowStreakMs = avgDt > 24 ? slowStreakMs + (now - windowStart) : 0;
    windowStart = now;
    frameCount = 0;
    frameDtSum = 0;
    if (slowStreakMs < 2000) return false;
    degradeStage += 1;
    slowStreakMs = 0;
    if (degradeStage === 1) resize();
    if (degradeStage >= 3) {
      onCssFallback();
      return true;
    }
    return false;
  };

  const shouldWaitForStep = (dt: number, cur: LiveProps, isCalm: boolean): boolean =>
    !cur.reducedMotion && dt < (isCalm ? 33.3 : 16.0);

  const drawStep = (now: number) => {
    if (!pipe) return;
    const cur = liveRef.current;
    const isCalm = CALM_AURORA_STATES.has(cur.state);
    const dt = now - lastDrawTs;
    if (shouldWaitForStep(dt, cur, isCalm)) {
      rafId = window.requestAnimationFrame(drawFrame);
      return;
    }
    if (!isCalm && !cur.reducedMotion && trackPerf(now, dt)) return;
    lastDrawTs = now;
    const tSec = cur.reducedMotion ? 4.0 : (now - startEpoch) / 1000;
    const dtFactor = Math.min(1, Math.max(0.05, dt / 350));
    drawAuroraStep(
      gl,
      canvas,
      pipe.uniforms,
      cur,
      smooth,
      dtFactor,
      tSec,
      degradeStage >= 2 ? 2 : 4
    );
    if (!cur.reducedMotion) rafId = window.requestAnimationFrame(drawFrame);
  };

  const drawFrame = (now: number) => {
    if (cancelled) return;
    if (document.hidden) {
      lastDrawTs = now;
      rafId = window.requestAnimationFrame(drawFrame);
      return;
    }
    drawStep(now);
  };

  rafId = window.requestAnimationFrame(drawFrame);
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(rafId);
    window.removeEventListener("resize", resize);
    canvas.removeEventListener("webglcontextlost", onContextLost);
    canvas.removeEventListener("webglcontextrestored", onContextRestored);
    if (pipe?.buffer) gl.deleteBuffer(pipe.buffer);
    if (pipe?.program) gl.deleteProgram(pipe.program);
  };
}

function readAuroraConfig(blackScreen: boolean, guiding: boolean) {
  const mode = (process.env.NEXT_PUBLIC_AURORA_MODE || "auto").toLowerCase();
  const enabledFlag = (process.env.NEXT_PUBLIC_AURORA_ENABLED || "true").toLowerCase() !== "false";
  const enabled = enabledFlag && mode !== "off";
  return { mode, suppressed: !enabled || blackScreen || guiding };
}

/** Full-viewport WebGL aurora curtains behind the BAYMAX orb with CSS fallback. */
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

  const { mode, suppressed } = readAuroraConfig(blackScreen, guiding);
  const fallbackActive = useCssFallback || contextLost || mode === "css";

  const liveRef = useRef<LiveProps>({
    state,
    audioLevel,
    micLevel,
    seeing,
    alarmRinging,
    theme,
    reducedMotion,
  });
  useEffect(() => {
    liveRef.current = { state, audioLevel, micLevel, seeing, alarmRinging, theme, reducedMotion };
  }, [state, audioLevel, micLevel, seeing, alarmRinging, theme, reducedMotion]);

  useEffect(() => {
    onFallbackRef.current?.(fallbackActive);
  }, [fallbackActive]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (suppressed || useCssFallback || mode === "css" || typeof window === "undefined") return;
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
    if (!canvas || !gl) {
      queueMicrotask(() => setUseCssFallback(true));
      return;
    }
    const cleanup = createWebGlRenderRunner(canvas, gl, liveRef, setContextLost, () =>
      setUseCssFallback(true)
    );
    if (!cleanup) {
      queueMicrotask(() => setUseCssFallback(true));
      return;
    }
    return cleanup;
  }, [mode, suppressed, useCssFallback]);

  if (suppressed || fallbackActive) return null;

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

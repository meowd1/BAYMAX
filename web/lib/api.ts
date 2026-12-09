/** Typed REST client for BAYMAX FastAPI backend (proxied through /api/*). */

import type { TodayStateResponse } from "./protocol";

export interface HealthResponse {
  ok: boolean;
  livekit: boolean;
  gemini_key: boolean;
  google_maps_key?: boolean;
  internal_secret_set?: boolean;
  db: boolean;
  worker?: "running" | "stopped";
}

export interface SessionResponse {
  room: string;
  pairCode: string;
  phoneUrl: string;
  judgeToken: string;
  livekitUrl: string;
  visionToken: string;
}

export interface TokenResponse {
  room: string;
  token: string;
  livekitUrl: string;
  visionToken: string;
}

export function buildApiUrl(pathWithQuery: string): string {
  const override = process.env.NEXT_PUBLIC_BACKEND_URL?.trim().replace(/\/+$/, "");
  if (override) {
    return `${override}${pathWithQuery}`;
  }
  return pathWithQuery;
}

export async function getHealth(): Promise<HealthResponse> {
  const res = await fetch(buildApiUrl("/api/health"), { cache: "no-store" });
  if (!res.ok) throw new Error(`Health failed (${res.status})`);
  return (await res.json()) as HealthResponse;
}

export async function createSession(room?: string): Promise<SessionResponse> {
  const res = await fetch(buildApiUrl("/api/session"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(room ? { room } : {}),
  });
  if (!res.ok) throw new Error(`Session creation failed (${res.status})`);
  return (await res.json()) as SessionResponse;
}

export async function createPhoneToken(params: {
  room?: string;
  pairCode?: string;
}): Promise<TokenResponse> {
  const res = await fetch(buildApiUrl("/api/token"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      room: params.room || undefined,
      pairCode: params.pairCode || undefined,
      role: "phone",
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(err || `Token failed (${res.status})`);
  }
  return (await res.json()) as TokenResponse;
}

export async function getTodayState(room?: string): Promise<TodayStateResponse> {
  const qs = room ? `?room=${encodeURIComponent(room)}` : "";
  const res = await fetch(buildApiUrl(`/api/state/today${qs}`), { cache: "no-store" });
  if (!res.ok) throw new Error(`State fetch failed (${res.status})`);
  return (await res.json()) as TodayStateResponse;
}

export function buildWsUrl(pathWithQuery: string): string {
  if (typeof window === "undefined") return "";
  const override = process.env.NEXT_PUBLIC_BACKEND_URL?.trim();
  if (override) {
    try {
      const target = new URL(override, window.location.href);
      target.protocol = target.protocol === "https:" ? "wss:" : "ws:";
      return `${target.origin}${pathWithQuery}`;
    } catch {
      // Fall back to current origin
    }
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${pathWithQuery}`;
}

/**
 * Server-side runtime helper for calling the internal `backend` Vercel service
 * via the injected `BACKEND_URL` service binding (never evaluated at build time).
 */
export function getServerBackendUrl(): string {
  return process.env.BACKEND_URL || "http://127.0.0.1:8000";
}

export async function fetchFromBackend(path: string, init?: RequestInit): Promise<Response> {
  const target = new URL(path, getServerBackendUrl());
  return fetch(target, init);
}

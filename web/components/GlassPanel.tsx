"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { PanelKind } from "@/lib/protocol";

export interface GlassPanelProps {
  panel: PanelKind;
  title: string;
  ttlSeconds: number;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Auto-hiding translucent glass bottom sheet (<=45vh, 250ms ease).
 * Supports swipe-down, touch-pause on countdown, close button, and aria-live announcements.
 */
export function GlassPanel({
  panel,
  title,
  ttlSeconds,
  onClose,
  children,
}: GlassPanelProps) {
  const pausedRef = useRef(false);
  const remainingMsRef = useRef(ttlSeconds * 1000);
  const startYRef = useRef<number | null>(null);

  useEffect(() => {
    remainingMsRef.current = ttlSeconds * 1000;
  }, [panel, ttlSeconds, children]);

  useEffect(() => {
    if (panel === "none") return;
    const stepMs = 200;
    const id = window.setInterval(() => {
      if (pausedRef.current) return;
      remainingMsRef.current -= stepMs;
      if (remainingMsRef.current <= 0) {
        onClose();
      }
    }, stepMs);
    return () => window.clearInterval(id);
  }, [panel, onClose]);

  if (panel === "none") return null;

  return (
    <section
      role="region"
      aria-label={`${title} panel`}
      aria-live="polite"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation();
        pausedRef.current = true;
        startYRef.current = e.clientY;
      }}
      onPointerMove={(e) => {
        if (startYRef.current !== null && e.clientY - startYRef.current > 44) {
          startYRef.current = null;
          onClose();
        }
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        startYRef.current = null;
        pausedRef.current = false;
      }}
      onPointerLeave={() => {
        pausedRef.current = false;
      }}
      className="baymax-glass fixed inset-x-3 bottom-3 z-40 mx-auto max-h-[45vh] max-w-md overflow-y-auto p-4 transition-all duration-250 ease-out"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="h-1 w-8 rounded-full bg-[var(--foreground)] opacity-25"
          />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-color)]">
            {title}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${title} panel`}
          className="flex h-12 min-w-12 items-center justify-center rounded-full px-3 text-xs font-medium text-[var(--muted-color)] hover:text-[var(--foreground)]"
        >
          Close
        </button>
      </div>
      {children}
    </section>
  );
}

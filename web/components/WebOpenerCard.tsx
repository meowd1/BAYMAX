"use client";

import type { WebPendingPayload } from "@/lib/protocol";

interface WebOpenerCardProps {
  pending: WebPendingPayload;
  onOpen: () => void;
  onCancel: () => void;
}

/**
 * Two-step pending-open card: browsers block popups without a fresh tap,
 * so the user's next screen tap or clicking this card executes window.open.
 */
export function WebOpenerCard({ pending, onOpen, onCancel }: WebOpenerCardProps) {
  return (
    <section
      role="region"
      aria-live="polite"
      aria-label={`Open ${pending.label}. Tap anywhere on screen or tap Open to continue.`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="baymax-glass fixed inset-x-3 bottom-4 z-40 mx-auto max-w-md cursor-pointer p-4 transition-all duration-250 ease-out"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#2EE6C5]">
            Ready to open · Tap anywhere
          </div>
          <h3 className="truncate text-sm font-semibold">Open {pending.label}</h3>
          <p className="mt-0.5 text-[11px] text-[var(--muted-color)]">
            Listening pauses while you visit {pending.site}. Come back to resume.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCancel();
            }}
            aria-label="Cancel opening site"
            className="flex h-12 min-w-12 items-center justify-center rounded-full px-3 text-xs text-[var(--muted-color)] hover:text-[var(--foreground)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            aria-label={`Open ${pending.label}`}
            className="flex h-12 min-w-12 items-center justify-center rounded-full bg-[#2EE6C5] px-4 text-xs font-semibold text-[#0A1020]"
          >
            Open
          </button>
        </div>
      </div>
    </section>
  );
}

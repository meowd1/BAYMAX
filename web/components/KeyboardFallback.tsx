"use client";

import { useState, type FormEvent } from "react";

interface KeyboardFallbackProps {
  disabled: boolean;
  onSend: (text: string) => Promise<void>;
}

/** Minimal bottom-right keyboard toggle -> single text input over lk.chat. */
export function KeyboardFallback({ disabled, onSend }: KeyboardFallbackProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || disabled) return;
    setText("");
    setOpen(false);
    await onSend(clean);
  };

  return (
    <div
      className="fixed bottom-4 right-4 z-30 flex items-center gap-2"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {open && (
        <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type to BAYMAX…"
            aria-label="Type a message to BAYMAX"
            autoFocus
            disabled={disabled}
            className="baymax-glass h-12 w-60 rounded-full px-4 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-color)] outline-none focus:ring-2 focus:ring-[var(--aurora-teal)]"
          />
        </form>
      )}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={open ? "Close text input" : "Open text input"}
        className="baymax-glass flex h-12 w-12 items-center justify-center rounded-full text-[var(--foreground)] transition hover:opacity-90"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <path d="M7 10h.01M11 10h.01M15 10h.01M17 10h.01M7 14h10" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

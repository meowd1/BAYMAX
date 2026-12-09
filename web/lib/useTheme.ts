"use client";

import { useCallback, useEffect, useState } from "react";

export type BaymaxTheme = "night" | "light";

const STORAGE_KEY = "baymax.theme";

function readInitialTheme(): BaymaxTheme {
  const envDefault = (process.env.NEXT_PUBLIC_DEFAULT_THEME || "night").trim().toLowerCase();
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "night" || saved === "light") return saved;
    } catch {
      // Storage unavailable
    }
    if (envDefault === "auto") {
      try {
        return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "night";
      } catch {
        return "night";
      }
    }
  }
  return envDefault === "light" ? "light" : "night";
}

/**
 * Manages BAYMAX's Night/Light theme CSS variable attribute, localStorage persistence,
 * and system prefers-color-scheme hint cleanly.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<BaymaxTheme>(() => readInitialTheme());

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const envDefault = (process.env.NEXT_PUBLIC_DEFAULT_THEME || "night").trim().toLowerCase();
    if (envDefault !== "auto") return;
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      saved = null;
    }
    if (saved === "night" || saved === "light") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => setThemeState(mq.matches ? "light" : "night");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const setTheme = useCallback((next: BaymaxTheme) => {
    setThemeState(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage restrictions
      }
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "night" ? "light" : "night");
  }, [setTheme, theme]);

  return { theme, setTheme, toggleTheme };
}

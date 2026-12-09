"use client";

import { useEffect, useRef, useState } from "react";
import type { MediaStatePayload } from "@/lib/protocol";

interface YTPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  setVolume: (vol: number) => void;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YTGlobal {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YTPlayer }) => void;
        onStateChange?: (ev: { data: number }) => void;
        onError?: (ev: { data: number }) => void;
      };
    }
  ) => YTPlayer;
  PlayerState?: {
    PLAYING: number;
    PAUSED: number;
    ENDED: number;
  };
}

declare global {
  interface Window {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface YouTubePlayerCardProps {
  media: MediaStatePayload;
  ducked: boolean;
  forcePaused: boolean;
  duckLevel?: number;
  onMediaAction: (action: {
    action: "pause" | "resume" | "next" | "volume_up" | "volume_down" | "close";
    id?: string;
    title?: string;
  }) => void;
  onNonEmbeddableFallback: (videoId: string, title: string) => void;
}

let ytScriptPromise: Promise<void> | null = null;

function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytScriptPromise) return ytScriptPromise;
  ytScriptPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
  });
  return ytScriptPromise;
}

/**
 * Official YouTube IFrame Player glass card with tap-to-start, voice ducking,
 * safety auto-pause, headphone tip, and non-embeddable pending-open fallback.
 */
export function YouTubePlayerCard({
  media,
  ducked,
  forcePaused,
  duckLevel = 20,
  onMediaAction,
  onNonEmbeddableFallback,
}: YouTubePlayerCardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [embedError, setEmbedError] = useState(false);

  const onFallbackRef = useRef(onNonEmbeddableFallback);
  useEffect(() => {
    onFallbackRef.current = onNonEmbeddableFallback;
  }, [onNonEmbeddableFallback]);

  const videoId = media.id;
  const videoTitle = media.title || "YouTube Video";
  const baseVol = typeof media.volume === "number" ? media.volume : 75;

  useEffect(() => {
    if (!videoId || media.status === "closed") return;
    let cancelled = false;

    void loadYouTubeIframeApi().then(() => {
      if (cancelled || !hostRef.current || !window.YT?.Player) return;
      if (playerRef.current) {
        playerRef.current.destroy();
        playerRef.current = null;
      }
      hostRef.current.innerHTML = "";
      const mountEl = document.createElement("div");
      hostRef.current.appendChild(mountEl);

      playerRef.current = new window.YT.Player(mountEl, {
        videoId,
        playerVars: {
          playsinline: 1,
          controls: 1,
          modestbranding: 1,
          rel: 0,
          enablejsapi: 1,
        },
        events: {
          onReady: (ev) => {
            if (cancelled) return;
            ev.target.setVolume(baseVol);
            setReady(true);
            setStarted(false);
            setEmbedError(false);
          },
          onStateChange: (ev) => {
            if (ev.data === 1) setStarted(true);
            else if (ev.data === 2 || ev.data === 0) setStarted(false);
          },
          onError: () => {
            if (cancelled) return;
            setEmbedError(true);
            onFallbackRef.current(videoId, videoTitle);
          },
        },
      });
    });

    return () => {
      cancelled = true;
      setReady(false);
      setStarted(false);
      if (playerRef.current) {
        playerRef.current.destroy();
        playerRef.current = null;
      }
    };
  }, [baseVol, media.status, videoId, videoTitle]);

  // Voice & remote action syncing (volume ducking + force pause)
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !ready) return;
    try {
      p.setVolume(ducked ? duckLevel : baseVol);
    } catch {
      // ignore
    }
  }, [baseVol, duckLevel, ducked, ready]);

  useEffect(() => {
    const p = playerRef.current;
    if (!p || !ready) return;
    try {
      if (forcePaused || media.status === "paused") {
        p.pauseVideo();
      } else if (media.status === "playing" && started) {
        p.playVideo();
      }
    } catch {
      // ignore
    }
  }, [forcePaused, media.status, ready, started]);

  if (!videoId || media.status === "closed") return null;

  return (
    <section
      role="region"
      aria-live="polite"
      aria-label={`Now playing ${videoTitle}`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="baymax-glass fixed inset-x-3 bottom-4 z-30 mx-auto max-w-md p-3.5 transition-all duration-250 ease-out"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#35C8FF]">
            {forcePaused ? "Paused (safety)" : started ? "Now playing" : "Tap Play to start"}
          </div>
          <h3 className="truncate text-sm font-semibold">{videoTitle}</h3>
          {(media.channel || media.duration) && (
            <p className="truncate text-[11px] text-[var(--muted-color)]">
              {[media.channel, media.duration].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            playerRef.current?.pauseVideo();
            onMediaAction({ action: "close", id: videoId, title: videoTitle });
          }}
          aria-label="Close YouTube player"
          className="flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-xs text-[var(--muted-color)] hover:text-[var(--foreground)]"
        >
          ✕
        </button>
      </div>

      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black/70">
        <div ref={hostRef} className="h-full w-full [&>iframe]:h-full [&>iframe]:w-full" />
        {!started && !embedError && (
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              const p = playerRef.current;
              if (!p) return;
              p.setVolume(ducked ? duckLevel : baseVol);
              p.playVideo();
              setStarted(true);
              onMediaAction({ action: "resume", id: videoId, title: videoTitle });
            }}
            aria-label={`Play ${videoTitle}`}
            className="absolute inset-0 flex items-center justify-center bg-black/35 text-sm font-semibold text-white transition hover:bg-black/25 disabled:opacity-60"
          >
            <span className="rounded-full bg-[#2EE6C5] px-5 py-2.5 text-[#0A1020] shadow">
              {ready ? "▶ Tap to Play" : "Loading player…"}
            </span>
          </button>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (started) {
                playerRef.current?.pauseVideo();
                setStarted(false);
                onMediaAction({ action: "pause", id: videoId, title: videoTitle });
              } else {
                playerRef.current?.playVideo();
                setStarted(true);
                onMediaAction({ action: "resume", id: videoId, title: videoTitle });
              }
            }}
            className="flex h-10 min-w-10 items-center justify-center rounded-full bg-white/10 px-3 font-medium"
          >
            {started ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            onClick={() => onMediaAction({ action: "next", id: videoId, title: videoTitle })}
            className="flex h-10 min-w-10 items-center justify-center rounded-full bg-white/10 px-3 font-medium"
          >
            Next
          </button>
        </div>
        <span className="truncate text-[10px] text-[var(--muted-color)]">
          Headphones recommended to prevent mic echo
        </span>
      </div>
    </section>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import type { LocationFixPayload } from "./protocol";

export interface UseLocationOptions {
  enabled: boolean;
  onFix: (fix: LocationFixPayload) => void;
  onError?: (code: "denied" | "unavailable", message: string) => void;
}

/**
 * Consent-gated GPS watcher. Never calls navigator.geolocation until `enabled` is true.
 */
export function useLocation({ enabled, onFix, onError }: UseLocationOptions) {
  const [status, setStatus] = useState<"off" | "watching" | "denied" | "unavailable">("off");
  const onFixRef = useRef(onFix);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onFixRef.current = onFix;
    onErrorRef.current = onError;
  }, [onFix, onError]);

  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !("geolocation" in navigator)) {
      return;
    }

    let cancelled = false;
    let watchId: number | null = null;
    let fallbackWatchId: number | null = null;

    const emitFix = (pos: GeolocationPosition) => {
      if (cancelled) return;
      setStatus("watching");
      onFixRef.current({
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        accuracy_m: Math.round(pos.coords.accuracy),
        speed: typeof pos.coords.speed === "number" ? pos.coords.speed : null,
        heading:
          typeof pos.coords.heading === "number" && !Number.isNaN(pos.coords.heading)
            ? pos.coords.heading
            : null,
        ts: Math.round(pos.timestamp / 1000),
      });
    };

    const startNetworkFallback = () => {
      if (cancelled || fallbackWatchId !== null) return;
      const networkOpts: PositionOptions = {
        enableHighAccuracy: false,
        maximumAge: 60_000,
        timeout: 15_000,
      };
      navigator.geolocation.getCurrentPosition(
        emitFix,
        (err) => {
          if (cancelled) return;
          if (err.code === err.PERMISSION_DENIED) {
            setStatus("denied");
            onErrorRef.current?.("denied", "Location permission was denied.");
          } else {
            setStatus("unavailable");
            onErrorRef.current?.(
              "unavailable",
              "Location is currently unavailable on this device."
            );
          }
        },
        networkOpts
      );
      fallbackWatchId = navigator.geolocation.watchPosition(
        emitFix,
        () => {
          // Keep retrying quietly unless permission was denied
        },
        networkOpts
      );
    };

    // Fast initial read + watch; laptops without GPS fall back cleanly to Wi-Fi/network location
    navigator.geolocation.getCurrentPosition(
      emitFix,
      (err) => {
        if (cancelled) return;
        if (err.code === err.PERMISSION_DENIED) {
          setStatus("denied");
          onErrorRef.current?.("denied", "Location permission was denied.");
        } else {
          startNetworkFallback();
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 30_000,
        timeout: 4_000,
      }
    );

    watchId = navigator.geolocation.watchPosition(
      emitFix,
      (err) => {
        if (cancelled) return;
        if (err.code === err.PERMISSION_DENIED) {
          setStatus("denied");
          onErrorRef.current?.("denied", "Location permission was denied.");
        } else {
          startNetworkFallback();
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 15_000,
        timeout: 8_000,
      }
    );

    return () => {
      cancelled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (fallbackWatchId !== null) navigator.geolocation.clearWatch(fallbackWatchId);
      setStatus("off");
    };
  }, [enabled]);

  return { locationStatus: enabled ? status : "off" };
}

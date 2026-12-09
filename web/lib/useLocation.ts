"use client";

import { useEffect, useRef, useState } from "react";
import type { LocationFixPayload } from "./protocol";

export interface UseLocationOptions {
  enabled: boolean;
  onFix: (fix: LocationFixPayload) => void;
  onError?: (code: "denied" | "unavailable", message: string) => void;
}

function toLocationFix(pos: GeolocationPosition): LocationFixPayload {
  const { coords, timestamp } = pos;
  return {
    lat: coords.latitude,
    lon: coords.longitude,
    accuracy_m: Math.round(coords.accuracy),
    speed: typeof coords.speed === "number" ? coords.speed : null,
    heading:
      typeof coords.heading === "number" && !Number.isNaN(coords.heading) ? coords.heading : null,
    ts: Math.round(timestamp / 1000),
  };
}

const HIGH_ACCURACY_OPTS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 30_000,
  timeout: 4_000,
};
const NETWORK_FALLBACK_OPTS: PositionOptions = {
  enableHighAccuracy: false,
  maximumAge: 60_000,
  timeout: 15_000,
};
const WATCH_HIGH_OPTS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 15_000,
  timeout: 8_000,
};

/** Consent-gated GPS watcher. Never calls navigator.geolocation until `enabled` is true. */
export function useLocation({ enabled, onFix, onError }: UseLocationOptions) {
  const [status, setStatus] = useState<"off" | "watching" | "denied" | "unavailable">("off");
  const onFixRef = useRef(onFix);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onFixRef.current = onFix;
    onErrorRef.current = onError;
  }, [onFix, onError]);

  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !("geolocation" in navigator)) return;

    let cancelled = false;
    let watchId: number | null = null;
    let fallbackWatchId: number | null = null;

    const emitFix = (pos: GeolocationPosition) => {
      if (cancelled) return;
      setStatus("watching");
      onFixRef.current(toLocationFix(pos));
    };

    const failLocation = (denied: boolean) => {
      if (cancelled) return;
      if (denied) {
        setStatus("denied");
        onErrorRef.current?.("denied", "Location permission was denied.");
      } else {
        setStatus("unavailable");
        onErrorRef.current?.("unavailable", "Location is currently unavailable on this device.");
      }
    };

    const startNetworkFallback = () => {
      if (cancelled || fallbackWatchId !== null) return;
      navigator.geolocation.getCurrentPosition(
        emitFix,
        (err) => failLocation(err.code === err.PERMISSION_DENIED),
        NETWORK_FALLBACK_OPTS
      );
      fallbackWatchId = navigator.geolocation.watchPosition(
        emitFix,
        () => {},
        NETWORK_FALLBACK_OPTS
      );
    };

    const handleHighAccuracyErr = (err: GeolocationPositionError) => {
      if (cancelled) return;
      if (err.code === err.PERMISSION_DENIED) failLocation(true);
      else startNetworkFallback();
    };

    navigator.geolocation.getCurrentPosition(emitFix, handleHighAccuracyErr, HIGH_ACCURACY_OPTS);
    watchId = navigator.geolocation.watchPosition(emitFix, handleHighAccuracyErr, WATCH_HIGH_OPTS);

    return () => {
      cancelled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (fallbackWatchId !== null) navigator.geolocation.clearWatch(fallbackWatchId);
      setStatus("off");
    };
  }, [enabled]);

  return { locationStatus: enabled ? status : "off" };
}

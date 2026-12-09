"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type HeadingSource = "absolute" | "relative" | "none";

export interface DeviceHeadingState {
  headingDeg: number | null;
  source: HeadingSource;
}

interface DeviceOrientationEventWithIos extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

type RequestPermissionFn = () => Promise<"granted" | "denied">;

/**
 * Circular exponential moving average in degrees (0..360) so 359 <-> 0 wraps smoothly.
 */
function smoothHeadingDeg(prevDeg: number | null, nextDeg: number, alpha = 0.25): number {
  const norm = ((nextDeg % 360) + 360) % 360;
  if (prevDeg === null) return norm;
  const prevRad = (prevDeg * Math.PI) / 180;
  const nextRad = (norm * Math.PI) / 180;
  const sin = (1 - alpha) * Math.sin(prevRad) + alpha * Math.sin(nextRad);
  const cos = (1 - alpha) * Math.cos(prevRad) + alpha * Math.cos(nextRad);
  return ((Math.atan2(sin, cos) * 180) / Math.PI + 360) % 360;
}

/**
 * Android-first compass heading using `deviceorientationabsolute`, falling back to
 * `deviceorientation` (`webkitCompassHeading` on iOS). Zero permission prompt on Android Chrome.
 */
export function useDeviceHeading(active: boolean) {
  const [state, setState] = useState<DeviceHeadingState>({ headingDeg: null, source: "none" });
  const [permissionGranted, setPermissionGranted] = useState(true);
  const smoothedRef = useRef<number | null>(null);
  const hasAbsoluteRef = useRef(false);

  const requestPermission = useCallback(async () => {
    if (typeof window === "undefined") return;
    const ctor = window.DeviceOrientationEvent as unknown as
      { requestPermission?: RequestPermissionFn } | undefined;
    if (ctor && typeof ctor.requestPermission === "function") {
      try {
        const res = await ctor.requestPermission();
        setPermissionGranted(res === "granted");
      } catch {
        setPermissionGranted(false);
      }
    } else {
      setPermissionGranted(true);
    }
  }, []);

  useEffect(() => {
    if (!active || !permissionGranted || typeof window === "undefined") {
      return;
    }

    const screenAngle = (): number => {
      const orient = window.screen?.orientation?.angle;
      return typeof orient === "number" ? orient : 0;
    };

    const handleAbsolute = (ev: DeviceOrientationEvent) => {
      if (typeof ev.alpha !== "number") return;
      hasAbsoluteRef.current = true;
      const raw = (360 - ev.alpha + screenAngle()) % 360;
      const smoothed = smoothHeadingDeg(smoothedRef.current, raw);
      smoothedRef.current = smoothed;
      setState({ headingDeg: Math.round(smoothed), source: "absolute" });
    };

    const handleRelative = (ev: DeviceOrientationEvent) => {
      if (hasAbsoluteRef.current) return;
      const iosEv = ev as DeviceOrientationEventWithIos;
      let raw: number | null = null;
      if (
        typeof iosEv.webkitCompassHeading === "number" &&
        !Number.isNaN(iosEv.webkitCompassHeading)
      ) {
        raw = iosEv.webkitCompassHeading;
      } else if (ev.absolute && typeof ev.alpha === "number") {
        raw = (360 - ev.alpha + screenAngle()) % 360;
      }
      if (raw === null) return;
      const smoothed = smoothHeadingDeg(smoothedRef.current, raw);
      smoothedRef.current = smoothed;
      setState({
        headingDeg: Math.round(smoothed),
        source:
          ev.absolute || typeof iosEv.webkitCompassHeading === "number" ? "absolute" : "relative",
      });
    };

    window.addEventListener("deviceorientationabsolute", handleAbsolute as EventListener);
    window.addEventListener("deviceorientation", handleRelative);
    return () => {
      window.removeEventListener("deviceorientationabsolute", handleAbsolute as EventListener);
      window.removeEventListener("deviceorientation", handleRelative);
    };
  }, [active, permissionGranted]);

  return {
    headingDeg: active ? state.headingDeg : null,
    source: active ? state.source : ("none" as HeadingSource),
    requestPermission,
  };
}

"use client";

interface WaterRingProps {
  totalMl: number;
  goalMl: number;
}

/** Soft aqua progress arc rendered around the orb when water is logged. */
export function WaterRing({ totalMl, goalMl }: WaterRingProps) {
  const ratio = Math.max(0, Math.min(1, goalMl > 0 ? totalMl / goalMl : 0));
  const radius = 48;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - ratio);

  return (
    <svg
      viewBox="0 0 100 100"
      className="pointer-events-none absolute -inset-3 h-[calc(100%+1.5rem)] w-[calc(100%+1.5rem)] -rotate-90"
      aria-hidden="true"
    >
      <circle
        cx="50"
        cy="50"
        r={radius}
        fill="none"
        stroke="rgba(124, 198, 216, 0.2)"
        strokeWidth="2.5"
      />
      <circle
        cx="50"
        cy="50"
        r={radius}
        fill="none"
        stroke="rgba(124, 198, 216, 0.78)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        className="transition-[stroke-dashoffset] duration-700 ease-out"
      />
    </svg>
  );
}

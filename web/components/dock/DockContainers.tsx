"use client";

import type { ReactNode } from "react";

export function DesktopDockSection({
  minimized,
  headerDateLabel,
  dayCount,
  muted,
  onExpand,
  children,
}: {
  minimized: boolean;
  headerDateLabel: string;
  dayCount: number;
  muted: string;
  onExpand: () => void;
  children: ReactNode;
}) {
  if (minimized) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onExpand();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        suppressHydrationWarning
        aria-label="Expand calendar dock"
        className="baymax-glass fixed top-4 left-4 z-20 hidden items-center gap-2 px-3 py-2 text-xs font-medium lg:flex"
      >
        <span className="h-2 w-2 rounded-full bg-[#2EE6C5]" />
        <span suppressHydrationWarning>{headerDateLabel}</span>
        {dayCount > 0 && <span className={`text-[10px] ${muted}`}>· {dayCount}</span>}
      </button>
    );
  }
  return (
    <aside
      aria-label="Calendar Dock"
      onPointerDown={(e) => e.stopPropagation()}
      className="baymax-glass fixed top-4 left-4 z-20 hidden max-h-[calc(100dvh-5.5rem)] w-[252px] overflow-y-auto p-3 lg:block"
    >
      {children}
    </aside>
  );
}

export function TabletRailSection({
  expanded,
  todayStr,
  dayCount,
  onExpand,
  children,
}: {
  expanded: boolean;
  todayStr: string;
  dayCount: number;
  onExpand: () => void;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label="Calendar Rail"
      onPointerDown={(e) => e.stopPropagation()}
      className={`baymax-glass fixed top-4 left-3 z-30 hidden overflow-y-auto transition-all duration-300 md:block lg:hidden ${
        expanded ? "max-h-[calc(100dvh-5.5rem)] w-[256px] p-3" : "bottom-20 w-[60px] p-2"
      }`}
    >
      {expanded ? (
        children
      ) : (
        <button
          type="button"
          onClick={onExpand}
          onMouseEnter={onExpand}
          aria-label="Expand Calendar Dock"
          className="flex h-full w-full flex-col items-center justify-between py-3 text-center"
        >
          <span suppressHydrationWarning className="font-mono text-xs font-semibold">
            {todayStr.slice(8)}
          </span>
          <span className="text-[10px] uppercase tracking-widest [writing-mode:vertical-rl]">
            Calendar · {dayCount}
          </span>
          <span className="h-2 w-2 rounded-full bg-[#2EE6C5]" />
        </button>
      )}
    </aside>
  );
}

export function PhoneDrawerSection({
  open,
  onOpenChange,
  edgeSwipeRef,
  drawerSwipeRef,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  edgeSwipeRef: { current: number | null };
  drawerSwipeRef: { current: number | null };
  children: ReactNode;
}) {
  if (!open) {
    return (
      <button
        type="button"
        aria-label="Open calendar dock"
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(true);
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          edgeSwipeRef.current = e.clientX;
        }}
        onPointerMove={(e) => {
          if (edgeSwipeRef.current !== null && e.clientX - edgeSwipeRef.current > 24) {
            edgeSwipeRef.current = null;
            onOpenChange(true);
          }
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          edgeSwipeRef.current = null;
        }}
        className="baymax-glass fixed top-1/2 left-0 z-30 h-28 w-4 -translate-y-1/2 rounded-l-none rounded-r-2xl md:hidden"
      />
    );
  }
  return (
    <aside
      aria-label="Calendar Dock drawer"
      onPointerDown={(e) => {
        e.stopPropagation();
        drawerSwipeRef.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (drawerSwipeRef.current !== null && drawerSwipeRef.current - e.clientX > 44) {
          drawerSwipeRef.current = null;
          onOpenChange(false);
        }
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        drawerSwipeRef.current = null;
      }}
      className="baymax-glass fixed top-4 left-3 z-40 max-h-[75dvh] w-[74vw] max-w-[260px] overflow-y-auto p-3 transition-transform duration-250 md:hidden"
    >
      {children}
    </aside>
  );
}

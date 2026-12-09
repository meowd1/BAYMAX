"use client";

import { QRCodeSVG } from "qrcode.react";

interface PairingQRProps {
  phoneUrl: string | null;
  room: string | null;
  pairCode: string | null;
  phoneConnected: boolean;
}

/** Shows pairing QR until the phone joins, then collapses to a quiet badge. */
export function PairingQR({ phoneUrl, room, pairCode, phoneConnected }: PairingQRProps) {
  if (phoneConnected) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white px-4 py-3 text-xs text-neutral-600">
        Phone connected ✓ {room ? `(${room})` : ""}
      </div>
    );
  }

  if (!phoneUrl) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-4 text-xs text-neutral-500">
        Creating room…
      </div>
    );
  }

  return (
    <div className="flex items-center gap-4 rounded-xl border border-neutral-200 bg-white p-4">
      <div className="shrink-0 rounded-lg border border-neutral-100 bg-white p-2">
        <QRCodeSVG value={phoneUrl} size={112} />
      </div>
      <div className="min-w-0 space-y-1 text-xs text-neutral-600">
        <div className="font-medium text-neutral-900">Scan on phone to pair</div>
        <div>
          Room: <span className="font-mono text-neutral-900">{room}</span> · Code:{" "}
          <span className="font-mono text-neutral-900">{pairCode}</span>
        </div>
        <div className="truncate font-mono text-[11px] text-neutral-400">{phoneUrl}</div>
      </div>
    </div>
  );
}

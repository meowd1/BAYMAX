"use client";

import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";

interface PairingQRProps {
  phoneUrl: string | null;
  room: string | null;
  pairCode: string | null;
  phoneConnected: boolean;
}

/** Shows pairing QR, clickable link, and copy button until phone joins. */
export function PairingQR({ phoneUrl, room, pairCode, phoneConnected }: PairingQRProps) {
  const [copied, setCopied] = useState(false);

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

  const copyUrl = () => {
    try {
      void navigator.clipboard?.writeText(phoneUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard optional in headless browsers
    }
  };

  return (
    <div className="flex items-center gap-4 rounded-xl border border-neutral-200 bg-white p-4">
      <div className="shrink-0 rounded-lg border border-neutral-100 bg-white p-2">
        <QRCodeSVG value={phoneUrl} size={112} />
      </div>
      <div className="min-w-0 flex-1 space-y-1.5 text-xs text-neutral-600">
        <div className="font-medium text-neutral-900">Scan on phone to pair</div>
        <div>
          Room: <span className="font-mono text-neutral-900">{room}</span> · Code:{" "}
          <span className="font-mono text-neutral-900">{pairCode}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <a
            href={phoneUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-md border border-neutral-300 bg-neutral-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-neutral-800"
          >
            Open phone view ↗
          </a>
          <button
            type="button"
            onClick={copyUrl}
            className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50"
          >
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        <div className="truncate font-mono text-[10px] text-neutral-400">{phoneUrl}</div>
      </div>
    </div>
  );
}

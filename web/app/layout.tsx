import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BAYMAX",
  description: "A friendly AI wellness companion and accessibility assistant.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#0a1020",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="night" className="h-full antialiased">
      <body className="min-h-full bg-[var(--bg-solid)] text-[var(--foreground)]">{children}</body>
    </html>
  );
}

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: ["*.trycloudflare.com"],
  async rewrites() {
    // On Vercel, top-level vercel.json rewrites route /api/* and /ws/* to the backend service.
    // Service bindings (BACKEND_URL) resolve at runtime in functions only, not during builds.
    if (process.env.VERCEL === "1") {
      return [];
    }
    const backendUrl = process.env.BACKEND_URL || "http://localhost:8000";
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

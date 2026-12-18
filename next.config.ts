import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page reads fresh local data; the classic dynamic model is simpler here (see docs/DECISIONS.md).
  cacheComponents: false,
  serverExternalPackages: ["better-sqlite3", "@prisma/adapter-better-sqlite3", "pg", "@prisma/adapter-pg"],
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          // Microphone only for this origin (speech practice); camera/geolocation never.
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=()" },
          // Browsers ignore this over plain HTTP (RFC 6797 §8.1), so it is harmless on 127.0.0.1; behind
          // HTTPS (phase 3) it keeps them on HTTPS for a year. No includeSubDomains: other subdomains
          // of the operator's domain are not ours to decide.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
    ];
  },
};

export default nextConfig;

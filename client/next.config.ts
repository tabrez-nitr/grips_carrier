import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  // During local dev (next dev), proxy /api calls to the local FastAPI server
  // Default matches `uvicorn main:app --reload` (port 8000).
  // For `pywrangler dev`, set API_URL=http://127.0.0.1:8787
  ...(isProd
    ? {}
    : {
        skipTrailingSlashRedirect: true,
        async rewrites() {
          const apiUrl = process.env.API_URL || "http://127.0.0.1:8000";
          return [
            {
              source: "/api/:path*",
              destination: `${apiUrl}/api/:path*`,
            },
          ];
        },
      }),
};

export default nextConfig;

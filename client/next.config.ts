import type { NextConfig } from "next";

// Local development proxies the documented same-origin API path to Express.
const localApiBaseUrl =
  process.env.LOCAL_API_BASE_URL ?? "http://localhost:4000/api/v1";

// Production keeps /api/v1 same-origin in the browser. This origin-only value
// is set per Vercel environment and must never be a hardcoded deployment URL.
function productionApiDestination(): string {
  const rawOrigin = process.env.API_BACKEND_ORIGIN?.trim();

  if (!rawOrigin) {
    throw new Error(
      "API_BACKEND_ORIGIN must be set to the backend deployment origin (for example https://<backend>.vercel.app) for production builds.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    throw new Error(`API_BACKEND_ORIGIN must be a valid URL: ${rawOrigin}`);
  }

  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error(
      "API_BACKEND_ORIGIN must contain only a scheme and host; the client appends /api/v1/:path*.",
    );
  }

  return `${parsed.origin}/api/v1/:path*`;
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    const destination =
      process.env.NODE_ENV === "production"
        ? productionApiDestination()
        : `${localApiBaseUrl}/:path*`;

    return [
      {
        source: "/api/v1/:path*",
        destination,
      },
    ];
  },
};

export default nextConfig;

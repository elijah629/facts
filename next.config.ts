import type { NextConfig } from "next";

const buildDate = new Date().toISOString().slice(0, 10);

const nextConfig: NextConfig = {
  typedRoutes: true,
  outputFileTracingIncludes: {
    "/api/grades": ["./drizzle/0005_gradebook_period_archive.sql"],
    "/api/grades/periods": ["./drizzle/0005_gradebook_period_archive.sql"],
    "/api/internal/sync": ["./drizzle/0005_gradebook_period_archive.sql"],
    "/mcp": ["./drizzle/0005_gradebook_period_archive.sql"],
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: buildDate,
  },
};

export default nextConfig;

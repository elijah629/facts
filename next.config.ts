import type { NextConfig } from "next";

const buildDate = new Date().toISOString().slice(0, 10);

const nextConfig: NextConfig = {
  typedRoutes: true,
  outputFileTracingIncludes: {
    "/api/grades/class-rank": ["./drizzle/0006_class_rank_consent.sql"],
    "/api/grades": [
      "./drizzle/0005_gradebook_period_archive.sql",
      "./drizzle/0006_class_rank_consent.sql",
    ],
    "/api/grades/periods": [
      "./drizzle/0005_gradebook_period_archive.sql",
      "./drizzle/0006_class_rank_consent.sql",
    ],
    "/api/internal/sync": [
      "./drizzle/0005_gradebook_period_archive.sql",
      "./drizzle/0006_class_rank_consent.sql",
    ],
    "/mcp": [
      "./drizzle/0005_gradebook_period_archive.sql",
      "./drizzle/0006_class_rank_consent.sql",
    ],
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: buildDate,
  },
};

export default nextConfig;

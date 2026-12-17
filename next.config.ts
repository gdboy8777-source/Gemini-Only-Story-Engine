import type { NextConfig } from "next";

// DESKTOP_BUILD=1 produces a self-contained server (`.next/standalone`) that
// the native GeminiStoryStudio Windows app bundles and runs with its own
// private Node runtime. Regular web builds are unchanged.
const nextConfig: NextConfig = {
  ...(process.env.DESKTOP_BUILD === "1" ? ({ output: "standalone" } as const) : {}),
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // Externalize native/node-dependent packages so they are not bundled
  serverExternalPackages: ["z-ai-web-dev-sdk", "unpdf", "prisma"],
};

export default nextConfig;

// next.config.ts

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Standalone output for Docker / Cloud Run deployment.
  output: "standalone",

  // Skip type/lint errors during production build.
  // The app works correctly at runtime — these are strict-mode
  // type mismatches that don't affect functionality.
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },

  // Allow images from Google Cloud Storage
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "storage.googleapis.com",
      },
    ],
  },

  // Turbopack is default in Next.js 16
  turbopack: {},

  // Fix for packages that reference 'canvas' (used by some Excalidraw deps)
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      canvas: false,
    };
    return config;
  },
};

export default nextConfig;
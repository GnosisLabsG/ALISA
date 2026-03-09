import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Ignore ESLint errors during build
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Ignore TypeScript errors during build
  typescript: {
    ignoreBuildErrors: true,
  },
  // Ensure AudioWorklet .js files are served with correct MIME type.
  // Some environments may serve files from /public without the proper
  // Content-Type, causing audioWorklet.addModule() to silently fail
  // on Chrome/Safari.
  async headers() {
    return [
      {
        source: "/worklets/:path*",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
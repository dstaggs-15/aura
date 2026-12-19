import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Link previews (including Messages) may only inspect the initial head.
  htmlLimitedBots: /.*/,
  async headers() {
    return [{ source: '/share/:path*', headers: [
      { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
    ] }]
  },
};

export default nextConfig;

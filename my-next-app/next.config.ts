import type { NextConfig } from "next";

/** `standalone` is for Docker/self-host; Vercel sets VERCEL=1 and hosts Next natively. */
const nextConfig: NextConfig = {
  ...(process.env.VERCEL ? {} : { output: "standalone" }),
};

export default nextConfig;

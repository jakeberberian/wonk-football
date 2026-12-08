import type { NextConfig } from 'next';

/** Which deploy this page came from, so an open tab can tell when a newer one is live. */
const build = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.VERCEL_DEPLOYMENT_ID ?? 'local';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: { NEXT_PUBLIC_BUILD_ID: build },
};

export default nextConfig;

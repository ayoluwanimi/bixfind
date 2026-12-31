const path = require('path')

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The monorepo root, so a stray lockfile higher up is not mistaken for it.
  outputFileTracingRoot: path.join(__dirname, '../../'),
  images: {
    unoptimized: true,
    deviceSizes: [640, 750, 1080, 1200],
    imageSizes: [16, 32, 48, 64, 96],
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  trailingSlash: false,
  compress: true,
  poweredByHeader: false,
  reactStrictMode: false,
  experimental: {
    optimizePackageImports: ['lucide-react', 'framer-motion', '@bixfind/ui', '@bixfind/core'],
  },
  async redirects() {
    return [
      { source: "/auth/login", destination: "/login", permanent: true },
      { source: "/auth/signup", destination: "/signup", permanent: true },
    ]
  },
}

module.exports = nextConfig
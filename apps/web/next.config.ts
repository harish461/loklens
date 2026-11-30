import path from 'path'
import { fileURLToPath } from 'url'

import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const nextConfig: NextConfig = {
  // Keep file tracing rooted at apps/web so Hostinger runtime packaging (hbuilds/current/nodejs)
  // resolves all node_modules (including react and react-dom) inside apps/web/node_modules.
  outputFileTracingRoot: path.resolve(dirname),
  // Allow LAN IP and localhost origins during development so /_next/static/* and /_next/webpack-hmr
  // are not blocked with 403 Forbidden when accessing http://192.168.1.15:3000/admin.
  allowedDevOrigins: ['192.168.1.15', '192.168.1.*', '127.0.0.1', 'localhost'],
  // Loaded only on the server, at run time (src/lib/ai): keep the Gemini SDK out of the webpack bundle.
  serverExternalPackages: ['@google/genai'],
  experimental: {
    // Next.js starts (CPU cores - 1) build workers. Hostinger's build host reports 62 cores, and 61 workers that
    // each load Payload + sharp exhaust the account's memory ("build worker exited ... SIGABRT"). Cap it.
    cpus: 4,
  },
  // Image delivery (custom loader over pre-generated sizes, architecture §5) is set up with the frontend.
  images: {
    localPatterns: [{ pathname: '/api/media/file/**' }],
  },
  webpack: (webpackConfig) => {
    webpackConfig.resolve.extensionAlias = {
      '.cjs': ['.cts', '.cjs'],
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    }
    return webpackConfig
  },
}

export default withPayload(nextConfig, { devBundleServerPackages: false })

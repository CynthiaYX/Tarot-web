import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['worker/**/*.test.ts', 'scripts/**/*.test.mjs'],
    exclude: [
      'scripts/indexnow.test.mjs',
      'scripts/indexnow-ci.test.mjs',
      'scripts/public-site-audit.test.mjs',
      'node_modules/**',
    ],
    restoreMocks: true,
  },
})

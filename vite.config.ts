import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { rooms } from './scripts/rooms.ts'

export default defineConfig({
  base: './',
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  plugins: [react(), {
    name: 'local-player-check-in',
    configureServer(server) { server.middlewares.use(rooms()) },
    configurePreviewServer(server) { server.middlewares.use(rooms()) },
  }],
  worker: { format: 'es' },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    testTimeout: 20000,
    coverage: {
      include: ['src/core/**/*.ts'],
      exclude: ['src/core/outlook.worker.ts', 'src/core/pack.ts'],
      thresholds: { lines: 85, branches: 75 },
    },
  },
})

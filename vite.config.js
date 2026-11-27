import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    sourcemap: false, // Ensure source maps are not generated or exposed in production
  },
  server: {
    open: true,
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
})

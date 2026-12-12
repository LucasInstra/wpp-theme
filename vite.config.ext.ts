import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: 'extension',
    emptyOutDir: false,
    copyPublicDir: false,
    target: 'es2022',
    minify: 'oxc',
    lib: {
      entry: fileURLToPath(new URL('./src/extension/main.tsx', import.meta.url)),
      formats: ['iife'],
      name: 'WppUi',
      fileName: () => 'app.js',
    },
  },
})

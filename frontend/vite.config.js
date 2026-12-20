import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.GATEWAY_URL || 'http://127.0.0.1:3000',
        rewrite: (path) => path.slice(4),
      },
    },
  },
});

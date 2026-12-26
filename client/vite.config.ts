import { defineConfig } from 'vite';

import react from '@vitejs/plugin-react';

// `npm run dev` expects the API on this machine. `npm run dev:live` uses the deployed one instead, so
// anything sent from it is real, exactly as on the live site.
const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:5000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
      '/health': { target: apiTarget, changeOrigin: true }
    }
  }
});

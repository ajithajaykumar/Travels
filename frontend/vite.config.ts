import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const TRUSTED_ORIGINS = new Set([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:5174',
  'http://localhost:5174',
]);

function adminSecurityHeadersPlugin(): Plugin {
  const applyMiddleware = (middlewares: { use: Function }) => {
    middlewares.use((req: any, res: any, next: () => void) => {
      if (req.url && req.url.startsWith('/admin')) {
        const reqOrigin = typeof req.headers?.origin === 'string' ? req.headers.origin : '';
        const host = typeof req.headers?.host === 'string' ? req.headers.host : '';
        const candidateOrigin = reqOrigin || (host ? `http://${host}` : '');
        if (candidateOrigin && TRUSTED_ORIGINS.has(candidateOrigin)) {
          res.setHeader('Access-Control-Allow-Origin', candidateOrigin);
          res.setHeader('Access-Control-Allow-Credentials', 'true');
          res.setHeader('Vary', 'Origin');
        }
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      }
      next();
    });
  };
  return {
    name: 'kgr-admin-security-headers',
    configureServer(server) {
      applyMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      applyMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [react(), adminSecurityHeadersPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    headers: {
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    headers: {
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; font-src 'self' data:; connect-src 'self' https://nominatim.openstreetmap.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    sourcemap: false,
    minify: 'esbuild',
    rollupOptions: {
      output: {
        entryFileNames: 'assets/app-[hash].js',
        chunkFileNames: 'assets/c-[hash].js',
        assetFileNames: 'assets/r-[hash][extname]',
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          motion: ['framer-motion', 'gsap', 'lenis'],
          icons: ['lucide-react'],
        },
      },
    },
  },
});

import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/target/**', '**/src-tauri/**'] } },
  // WebView2(Edge)だけで動かすので、古いブラウザ向けの変換はしない
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});

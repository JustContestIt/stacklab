import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base "./" so the built demo works from any path (static hosting, file share, artifact).
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173 },
})

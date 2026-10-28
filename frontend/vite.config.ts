import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const backend = 'http://127.0.0.1:8001'

// https://vite.dev/config/
// `npm run dev:lan` (mode "lan") serves HTTPS on every interface so a phone can open the app:
// browsers only allow geolocation on secure origins. The API and WebSocket go through the
// proxy below, so the backend itself never has to listen on the network.
export default defineConfig(({ mode }) => ({
  plugins: [tailwindcss(), react(), ...(mode === 'lan' ? [basicSsl()] : [])],
  server: {
    proxy: {
      '/api': backend,
      '/ws': { target: backend, ws: true },
    },
  },
}))

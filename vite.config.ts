import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { staticPages } from './scripts/staticPages'

export default defineConfig({
  plugins: [react(), tailwindcss(), staticPages()],
  base: './',
  build: {
    license: { fileName: 'third-party-licenses.txt' },
    rolldownOptions: {
      // EdgeOne detects an SPA from a single HTML entry and serves / on every miss.
      input: ['index.html', 'src/diagram.html'],
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-runtime', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    // Generated reports and test builds must not reload an open editor.
    watch: { ignored: ['**/.tmp-*/**'] },
    proxy: {
      '/api/ai': {
        target: 'https://opencode.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ai/, '')
      }
    }
  }
})

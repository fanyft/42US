import { fileURLToPath } from 'node:url'
const here = fileURLToPath(new URL('.', import.meta.url))
/** @type {import('tailwindcss').Config} */
export default {
  content: [here + 'index.html', here + 'src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'] },
      boxShadow: {
        card: '0 1px 2px rgba(16,24,40,.04), 0 1px 3px rgba(16,24,40,.06)',
        pop: '0 12px 32px -8px rgba(16,24,40,.18), 0 4px 8px -4px rgba(16,24,40,.08)',
      },
    },
  },
  plugins: [],
}

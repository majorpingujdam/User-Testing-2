/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx,js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        mono: ['"Space Mono"', '"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', '"Liberation Mono"', '"Courier New"', 'monospace'],
        display: ['"Cormorant Garamond"', 'serif'],
      },
      colors: {
        canvasBg: '#0a0a0a',
        wordPositive: '#e8e4d9',
        wordNegative: '#8b4049',
        wordNeutral: '#6b7c8b',
        accentGold: '#c9a227',
      },
      boxShadow: {
        soft: '0 18px 45px rgba(0,0,0,0.6)',
      },
    },
  },
  plugins: [],
}


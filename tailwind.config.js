/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        forge: {
          bg: '#080B12',
          surface: '#0F1420',
          elevated: '#161D2E',
          border: '#232E45',
          muted: '#64748B',
          accent: '#7C3AED',
          passed: '#10B981',
          failed: '#EF4444',
          running: '#8B5CF6',
          warning: '#F59E0B',
        },
      },
    },
  },
  plugins: [],
};

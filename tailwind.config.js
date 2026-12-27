/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: [
          '"IBM Plex Sans"',
          '"Plus Jakarta Sans"',
          '"Instrument Sans"',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'sans-serif',
        ],
        sans: [
          '"IBM Plex Sans"',
          '"Plus Jakarta Sans"',
          '"Instrument Sans"',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          '"IBM Plex Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'monospace',
        ],
      },
      colors: {
        forge: {
          bg: 'rgb(var(--forge-bg) / <alpha-value>)',
          surface: 'rgb(var(--forge-surface) / <alpha-value>)',
          elevated: 'rgb(var(--forge-elevated) / <alpha-value>)',
          border: 'rgb(var(--forge-border) / <alpha-value>)',
          ink: 'rgb(var(--forge-ink) / <alpha-value>)',
          secondary: 'rgb(var(--forge-secondary) / <alpha-value>)',
          muted: 'rgb(var(--forge-muted) / <alpha-value>)',
          accent: 'rgb(var(--forge-accent) / <alpha-value>)',
          passed: '#059669',
          failed: '#E11D48',
          running: '#0284C7',
          warning: '#D97706',
        },
      },
    },
  },
  plugins: [],
};

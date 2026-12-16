import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--canvas)',
        band: 'var(--band)',
        panel: 'var(--panel)',
        subtle: 'var(--subtle)',
        line: 'var(--line)',
        'line-strong': 'var(--line-strong)',
        ink: 'var(--ink)',
        'ink-2': 'var(--ink-2)',
        'ink-3': 'var(--ink-3)',
        primary: 'var(--primary)',
        'primary-fg': 'var(--primary-fg)',
        critical: 'var(--critical)',
        'critical-soft': 'var(--critical-soft)',
        'critical-ink': 'var(--critical-ink)',
        warning: 'var(--warning)',
        'warning-soft': 'var(--warning-soft)',
        'warning-ink': 'var(--warning-ink)',
        safe: 'var(--safe)',
        'safe-soft': 'var(--safe-soft)',
        'safe-ink': 'var(--safe-ink)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        pop: '0 8px 24px -8px rgba(9, 9, 11, 0.16), 0 2px 6px -2px rgba(9, 9, 11, 0.08)',
      },
    },
  },
  plugins: [],
};

export default config;

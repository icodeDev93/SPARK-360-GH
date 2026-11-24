/** @type {import('tailwindcss').Config} */

// Palettes are defined as RGB channel triplets in src/index.css (:root) so that
// opacity modifiers like `bg-slate-900/40` keep working.
const scale = (name: string) =>
  Object.fromEntries(
    ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'].map((step) => [
      step,
      `rgb(var(--${name}-${step}) / <alpha-value>)`,
    ]),
  );

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // `slate` is the app-wide neutral ("ink"); `indigo` is the brand colour.
        // Both names are kept so the existing pages pick up the new palette.
        slate: scale('ink'),
        indigo: scale('brand'),
        brand: scale('brand'),
        ink: scale('ink'),
        black: 'rgb(var(--ink-950) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'ui-sans-serif', 'sans-serif'],
        // Money and IDs: same family, tabular figures (see .font-mono in index.css)
        mono: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        lg: '0.625rem',
        xl: '0.875rem',
        '2xl': '1.125rem',
        '3xl': '1.5rem',
      },
      boxShadow: {
        xs: '0 1px 2px rgb(var(--ink-900) / 0.05)',
        sm: '0 1px 2px rgb(var(--ink-900) / 0.06), 0 1px 3px rgb(var(--ink-900) / 0.04)',
        DEFAULT: '0 1px 3px rgb(var(--ink-900) / 0.08), 0 1px 2px rgb(var(--ink-900) / 0.04)',
        md: '0 4px 8px -2px rgb(var(--ink-900) / 0.08), 0 2px 4px -2px rgb(var(--ink-900) / 0.04)',
        lg: '0 12px 16px -4px rgb(var(--ink-900) / 0.08), 0 4px 6px -2px rgb(var(--ink-900) / 0.03)',
        xl: '0 20px 24px -4px rgb(var(--ink-900) / 0.08), 0 8px 8px -4px rgb(var(--ink-900) / 0.03)',
        '2xl': '0 24px 48px -12px rgb(var(--ink-900) / 0.18)',
      },
      transitionTimingFunction: {
        out: 'cubic-bezier(0.23, 1, 0.32, 1)',
        'in-out': 'cubic-bezier(0.77, 0, 0.175, 1)',
      },
    },
  },
  plugins: [],
};

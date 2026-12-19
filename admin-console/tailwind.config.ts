/** @type {import('tailwindcss').Config} */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// Same design tokens as the main GeoStella app (see src/index.css :root).
const scale = (name: string) =>
  Object.fromEntries(
    ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'].map((step) => [
      step,
      `rgb(var(--${name}-${step}) / <alpha-value>)`,
    ]),
  );

export default {
  // Absolute paths: builds run from the project root.
  content: [
    resolve(here, 'index.html'),
    resolve(here, 'src/**/*.{js,ts,jsx,tsx}'),
    // Shared components borrowed from the main app (row menus, tooltip).
    resolve(here, '../src/components/ui/**/*.{ts,tsx}'),
  ],
  theme: {
    extend: {
      colors: {
        slate: scale('ink'),
        indigo: scale('brand'),
        brand: scale('brand'),
        ink: scale('ink'),
        black: 'rgb(var(--ink-950) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'ui-sans-serif', 'sans-serif'],
        mono: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        lg: '0.625rem',
        xl: '0.875rem',
        '2xl': '1.125rem',
      },
      boxShadow: {
        xs: '0 1px 2px rgb(var(--ink-900) / 0.05)',
        sm: '0 1px 2px rgb(var(--ink-900) / 0.06), 0 1px 3px rgb(var(--ink-900) / 0.04)',
        md: '0 4px 8px -2px rgb(var(--ink-900) / 0.08), 0 2px 4px -2px rgb(var(--ink-900) / 0.04)',
        lg: '0 12px 16px -4px rgb(var(--ink-900) / 0.08), 0 4px 6px -2px rgb(var(--ink-900) / 0.03)',
        xl: '0 20px 24px -4px rgb(var(--ink-900) / 0.10), 0 8px 8px -4px rgb(var(--ink-900) / 0.04)',
        '2xl': '0 24px 48px -12px rgb(var(--ink-900) / 0.22)',
      },
    },
  },
  plugins: [],
};

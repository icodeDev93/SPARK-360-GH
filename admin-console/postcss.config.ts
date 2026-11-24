import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// Point Tailwind at the admin console's own config. Without this, Tailwind looks in
// the folder the build runs from (the project root) and uses the main app's config,
// so classes only the admin console uses are never generated.
export default {
  plugins: {
    tailwindcss: { config: resolve(here, 'tailwind.config.ts') },
    autoprefixer: {},
  },
};

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import AutoImport from "unplugin-auto-import/vite";
import type { Plugin } from "vite";
// import { readdyJsxRuntimeProxyPlugin } from "./vite.jsx-runtime-proxy";

const base = process.env.BASE_PATH || "/";
const isPreview = process.env.IS_PREVIEW ? true : false;
//const proxyPlugins = isPreview ? [readdyJsxRuntimeProxyPlugin()] : [];

// Search engine files. The site address comes from the build (the app is served from the same
// origin as its API). Staging builds are kept out of search results entirely.
const siteUrl = (process.env.VITE_SITE_URL || process.env.VITE_API_URL || "https://geostella.movidatech.com").replace(/\/+$/, "");
const isStagingBuild = /staging/i.test(siteUrl);
const PUBLIC_PATHS = ["/pricing"];
const PRIVATE_PATHS = [
  "/admin", "/pos", "/inventory", "/customers", "/analytics", "/reports", "/settings", "/expenses", "/bank-deposit",
  "/deliveries", "/payroll", "/sales-history", "/suppliers", "/purchases", "/credit", "/users", "/logs",
  "/stock-transfer", "/businesses", "/subscription", "/support", "/accept-invite",
];

function seoFiles(): Plugin {
  return {
    name: "geostella-seo-files",
    transformIndexHtml(html) {
      const withUrl = html.replaceAll("__SITE_URL__", siteUrl);
      return isStagingBuild
        ? withUrl.replace("<head>", '<head>\n    <meta name="robots" content="noindex, nofollow" />')
        : withUrl;
    },
    generateBundle() {
      const robots = isStagingBuild
        ? "User-agent: *\nDisallow: /\n"
        : ["User-agent: *", "Allow: /", ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`), "", `Sitemap: ${siteUrl}/sitemap.xml`, ""].join("\n");
      this.emitFile({ type: "asset", fileName: "robots.txt", source: robots });
      if (!isStagingBuild) {
        const today = new Date().toISOString().slice(0, 10);
        const urls = PUBLIC_PATHS.map((p) =>
          `  <url><loc>${siteUrl}${p}</loc><lastmod>${today}</lastmod><priority>${p === "/" ? "1.0" : "0.8"}</priority></url>`).join("\n");
        this.emitFile({
          type: "asset",
          fileName: "sitemap.xml",
          source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
        });
      }
    },
  };
}
// https://vite.dev/config/
export default defineConfig({
  define: {
    __BASE_PATH__: JSON.stringify(base),
    __IS_PREVIEW__: JSON.stringify(isPreview),
    __READDY_PROJECT_ID__: JSON.stringify(process.env.PROJECT_ID || ""),
    __READDY_VERSION_ID__: JSON.stringify(process.env.VERSION_ID || ""),
    __READDY_AI_DOMAIN__: JSON.stringify(process.env.READDY_AI_DOMAIN || ""),
  },
  plugins: [
    // ...proxyPlugins,
    react(),
    seoFiles(),
    AutoImport({
      imports: [
        {
          react: [
            ["default", "React"],
            "useState",
            "useEffect",
            "useContext",
            "useReducer",
            "useCallback",
            "useMemo",
            "useRef",
            "useImperativeHandle",
            "useLayoutEffect",
            "useDebugValue",
            "useDeferredValue",
            "useId",
            "useInsertionEffect",
            "useSyncExternalStore",
            "useTransition",
            "startTransition",
            "lazy",
            "memo",
            "forwardRef",
            "createContext",
            "createElement",
            "cloneElement",
            "isValidElement",
          ],
        },
        {
          "react-router-dom": [
            "useNavigate",
            "useLocation",
            "useParams",
            "useSearchParams",
            "Link",
            "NavLink",
            "Navigate",
            "Outlet",
          ],
        },
        // React i18n
        {
          "react-i18next": ["useTranslation", "Trans"],
        },
      ],
      dts: true,
    }),
  ],
  base,
  build: {
    sourcemap: false,
    outDir: 'out',
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /[\\/]node_modules[\\/](react|react-dom|react-router-dom)[\\/]/ },
            { name: 'supabase-vendor', test: /[\\/]node_modules[\\/]@supabase[\\/]/ },
            { name: 'charts-vendor', test: /[\\/]node_modules[\\/](recharts|d3-|victory|@visx)[\\/]/ },
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 3000,
    host: "0.0.0.0",
  },
});

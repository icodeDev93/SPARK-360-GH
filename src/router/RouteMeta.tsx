import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/*
 * Title, description, canonical link and robots rule for each page. Only the public pages are
 * meant for search engines; everything behind sign-in is marked noindex.
 */

const SITE_NAME = 'GeoStella';
type Meta = { title: string; description: string };

const PUBLIC_PAGES: Record<string, Meta> = {
  '/pricing': {
    title: 'Pricing | GeoStella POS & Inventory Software, Ghana',
    description: 'Simple GeoStella plans in Ghana cedis, with every feature and unlimited staff included. Start with a free trial and pay by Mobile Money or bank transfer.',
  },
  '/register': {
    title: 'Create your account | GeoStella',
    description: 'Create a free GeoStella account and start selling with POS, stock, credit and reports for your shop or restaurant in Ghana.',
  },
  '/login': {
    title: 'Sign in | GeoStella',
    description: 'Sign in to GeoStella to manage your sales, stock, customers and reports.',
  },
};

function setMeta(attr: 'name' | 'property', key: string, content: string) {
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attr, key);
    document.head.appendChild(tag);
  }
  tag.content = content;
}

function setCanonical(href: string | null) {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!href) { link?.remove(); return; }
  if (!link) {
    link = document.createElement('link');
    link.rel = 'canonical';
    document.head.appendChild(link);
  }
  link.href = href;
}

export default function RouteMeta() {
  const { pathname } = useLocation();

  useEffect(() => {
    const path = pathname.replace(/\/+$/, '') || '/';
    const meta = PUBLIC_PAGES[path];
    const origin = window.location.origin;

    if (meta) {
      document.title = meta.title;
      setMeta('name', 'description', meta.description);
      setMeta('property', 'og:title', meta.title);
      setMeta('property', 'og:description', meta.description);
      setMeta('property', 'og:url', `${origin}${path}`);
      setMeta('name', 'twitter:title', meta.title);
      setMeta('name', 'twitter:description', meta.description);
      setMeta('name', 'robots', path === '/login' || path === '/register' ? 'noindex, follow' : 'index, follow');
      setCanonical(`${origin}${path}`);
    } else {
      document.title = SITE_NAME;
      setMeta('name', 'robots', 'noindex, nofollow');
      setCanonical(null);
    }
  }, [pathname]);

  return null;
}

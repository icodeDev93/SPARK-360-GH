import { useId, type ReactNode } from 'react';

export function BrandMark({ className = 'w-10 h-10' }: { className?: string }) {
  const gradientId = `geostella-mark-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="rgb(var(--brand-500))" />
          <stop offset="1" stopColor="rgb(var(--brand-700))" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${gradientId})`} />
      <path d="M18 45h28M21 45V25l11-7 11 7v20M27 45V33h10v12" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M25 25h6M39 25h1" stroke="rgb(var(--brand-200))" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

const FEATURES = [
  { icon: 'ri-shopping-bag-3-line', label: 'Point of sale' },
  { icon: 'ri-archive-drawer-line', label: 'Inventory' },
  { icon: 'ri-line-chart-line', label: 'Reports' },
];

// Artwork for the brand panel. Replace these files to change it.
// The cart is a transparent cut-out (background removed); the scene is a regular photo shown as a card.
const HERO_IMAGE = `${import.meta.env.BASE_URL}images/login-cart.webp`;
const SCENE_IMAGE = `${import.meta.env.BASE_URL}images/login-scene.webp`;

interface AuthShellProps {
  eyebrow: string;
  headline: ReactNode;
  lede: string;
  children: ReactNode;
}

export default function AuthShell({ eyebrow, headline, lede, children }: AuthShellProps) {
  return (
    <div className="min-h-screen flex bg-white">
      {/* Brand panel */}
      <aside className="hidden lg:flex lg:w-[44%] xl:w-[42%] relative overflow-hidden bg-slate-950 text-white flex-col">
        {/* Atmosphere: brand glow top-left, faint grid */}
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(70% 45% at 0% 0%, rgb(var(--brand-600) / 0.42) 0%, transparent 70%)',
          }}
        />
        <div
          aria-hidden
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              'linear-gradient(white 1px, transparent 1px), linear-gradient(90deg, white 1px, transparent 1px)',
            backgroundSize: '44px 44px',
            maskImage: 'radial-gradient(ellipse 80% 60% at 20% 20%, black 10%, transparent 70%)',
            WebkitMaskImage: 'radial-gradient(ellipse 80% 60% at 20% 20%, black 10%, transparent 70%)',
          }}
        />

        {/* Copy zone: always on a plain dark background, never over the image */}
        <div className="relative z-10 px-12 xl:px-14 pt-12 xl:pt-14 [@media(max-height:820px)]:pt-9">
          <div className="flex items-center gap-3">
            <BrandMark className="w-10 h-10 shadow-lg shadow-black/40 rounded-[14px]" />
            <div>
              <p className="font-display font-bold text-[17px] leading-tight">GeoStella</p>
              <p className="text-slate-400 text-[12.5px]">Business Management System</p>
            </div>
          </div>

          <div className="mt-14 xl:mt-16 [@media(max-height:820px)]:mt-9 max-w-[26rem]">
            <p className="text-indigo-300 text-[12px] font-semibold uppercase tracking-[0.14em] mb-4">{eyebrow}</p>
            <h2 className="font-display text-[38px] xl:text-[44px] [@media(max-height:820px)]:text-[34px] font-bold leading-[1.08] tracking-[-0.03em] text-white [text-wrap:balance]">
              {headline}
            </h2>
            <p className="text-slate-300/90 text-[15px] leading-relaxed mt-5 max-w-sm">{lede}</p>

            <ul className="mt-7 [@media(max-height:820px)]:mt-5 flex flex-wrap gap-2">
              {FEATURES.map(({ icon, label }) => (
                <li
                  key={label}
                  className="inline-flex items-center gap-1.5 h-8 pl-2.5 pr-3 rounded-full bg-white/[0.06] ring-1 ring-inset ring-white/10 text-[12.5px] font-medium text-slate-200"
                >
                  <i className={`${icon} text-indigo-300 text-[14px]`}></i>
                  {label}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Visual zone: storefront scene card behind, cart cut-out in front */}
        <div className="relative flex-1 min-h-0 [@media(max-height:600px)]:hidden" aria-hidden>
          {/* Glow behind the composition */}
          <div
            className="absolute right-[-15%] bottom-[-10%] w-[100%] aspect-square rounded-full"
            style={{ background: 'radial-gradient(closest-side, rgb(var(--brand-500) / 0.36), rgb(var(--brand-700) / 0.12) 60%, transparent 100%)' }}
          />

          {/* Composition box: sizes are relative to its height (cqh) so the overlap holds at any screen size */}
          <div className="absolute left-12 xl:left-14 right-0 top-[3%] bottom-[7%]" style={{ containerType: 'size' }}>
            {/* Scene card */}
            <div
              className="absolute left-0 top-0 aspect-square animate-fade-up"
              style={{ height: '88cqh', animationDelay: '80ms' }}
            >
              <div className="relative w-full h-full rounded-2xl overflow-hidden ring-1 ring-white/15 shadow-2xl shadow-black/50">
                <img
                  src={SCENE_IMAGE}
                  alt=""
                  draggable={false}
                  className="w-full h-full object-cover select-none"
                />
                {/* Tone the bright photo down into the panel's palette */}
                <div className="absolute inset-0 bg-gradient-to-tr from-slate-950/70 via-slate-950/10 to-transparent" />
                <div className="absolute inset-0 bg-indigo-950/20 mix-blend-multiply" />
                <div className="absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/10" />
              </div>

              {/* Badge pinned to the card edge; solid dark so text reads over the photo */}
              <div
                className="absolute z-20 left-4 -bottom-5 rounded-xl bg-slate-900/95 backdrop-blur-md ring-1 ring-inset ring-white/15 shadow-xl shadow-black/40 pl-2.5 pr-3.5 py-2 whitespace-nowrap animate-fade-up [@media(max-height:780px)]:hidden"
                style={{ animationDelay: '240ms' }}
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-7 h-7 rounded-full bg-emerald-400/15 ring-1 ring-emerald-300/30 flex items-center justify-center flex-shrink-0">
                    <i className="ri-check-line text-emerald-300 text-sm"></i>
                  </span>
                  <div>
                    <p className="text-[12.5px] font-semibold text-white leading-tight">Every sale, tracked</p>
                    <p className="text-[11px] text-slate-300 mt-0.5">Cash · MoMo · Credit</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Cart, overlapping the card's right edge */}
            <div
              className="absolute z-10 bottom-0 aspect-square animate-fade-up"
              style={{
                height: '90cqh',
                left: 'min(calc(88cqh * 0.6), calc(100cqw - 90cqh * 0.92))',
                animationDelay: '160ms',
              }}
            >
              <div className="absolute left-[14%] right-[10%] bottom-[1%] h-[7%] rounded-[50%] bg-black/70 blur-xl" />
              <img
                src={HERO_IMAGE}
                alt=""
                draggable={false}
                className="relative w-full h-full object-contain object-bottom select-none drop-shadow-[0_30px_40px_rgba(0,0,0,0.55)]"
              />
            </div>
          </div>

          {/* Bottom scrim blends the composition into the footer */}
          <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-slate-950 via-slate-950/70 to-transparent pointer-events-none" />
        </div>

        <p className="relative z-10 px-12 xl:px-14 pb-10 pt-4 text-slate-400 text-[12.5px] [@media(max-height:600px)]:mt-auto">
          Powered by{' '}
          <a
            href="https://movidatech.com"
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate-200 hover:text-white transition-colors"
          >
            MovidaTech
          </a>
          {' '}&copy; {new Date().getFullYear()}
        </p>
      </aside>

      {/* Form column */}
      <main className="flex-1 flex flex-col">
        <div className="flex lg:hidden items-center gap-2.5 px-6 pt-6">
          <BrandMark className="w-9 h-9" />
          <span className="font-display font-bold text-slate-900 text-[16px]">GeoStella</span>
        </div>
        <div className="flex-1 flex items-center justify-center px-6 py-10 sm:px-10">
          <div className="w-full max-w-[400px] animate-fade-up">{children}</div>
        </div>
      </main>
    </div>
  );
}

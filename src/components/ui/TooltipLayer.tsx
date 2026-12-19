import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * One tooltip for the whole app, mounted once at the root. It shows the name of any icon-only
 * button or link (from data-tooltip, title or aria-label) quickly on hover, straight away on
 * keyboard focus, and on a long press on touch screens. The browser's own slow `title` tooltip is
 * switched off as each element is first used: the title moves to data-tooltip (and becomes the
 * aria-label of an icon-only control, so screen readers still hear its name).
 *
 * To name a control: give it data-tooltip="Name" (or title / aria-label). To opt one out:
 * data-tooltip="".
 */

const HOVER_DELAY_MS = 250;
const LONG_PRESS_MS = 450;
const TOUCH_SHOW_MS = 1500;
const CANDIDATE = '[data-tooltip], [title], button, a, [role="button"]';

function isIconOnly(el: Element) {
  const text = (el.textContent ?? '').replace(/\s+/g, '');
  // Icon buttons may carry a small count badge (e.g. notifications "2").
  return text.length <= 2 && el.querySelector('i, svg, img') !== null;
}

/** The tooltip text for an element, or '' when it shouldn't get one. Moves `title` out of the way. */
function tooltipFor(start: EventTarget | null): { el: HTMLElement; text: string } | null {
  if (!(start instanceof Element)) return null;
  const el = start.closest<HTMLElement>(CANDIDATE);
  if (!el || el.matches('input, select, textarea, option, [contenteditable="true"]')) return null;
  if (el.getAttribute('aria-expanded') === 'true') return null; // its menu is open

  const title = el.getAttribute('title');
  if (title !== null) {
    el.removeAttribute('title');
    if (title.trim()) {
      if (!el.hasAttribute('data-tooltip')) el.setAttribute('data-tooltip', title);
      if (isIconOnly(el) && !el.hasAttribute('aria-label')) el.setAttribute('aria-label', title);
    }
  }

  const explicit = el.getAttribute('data-tooltip');
  if (explicit !== null) return explicit.trim() ? { el, text: explicit.trim() } : null;
  const aria = el.getAttribute('aria-label');
  if (aria?.trim() && isIconOnly(el)) return { el, text: aria.trim() };
  return null;
}

export default function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; rect: DOMRect } | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const currentEl = useRef<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearTimer = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
    const hide = () => { clearTimer(); currentEl.current = null; setTip(null); setPos(null); };
    const show = (el: HTMLElement, text: string) => {
      if (!el.isConnected) return;
      currentEl.current = el;
      setPos(null);
      setTip({ text, rect: el.getBoundingClientRect() });
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const found = tooltipFor(event.target);
      if (!found) { if (currentEl.current && !currentEl.current.contains(event.target as Node)) hide(); return; }
      if (found.el === currentEl.current) return;
      hide();
      currentEl.current = found.el;
      timer.current = setTimeout(() => show(found.el, found.text), HOVER_DELAY_MS);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (!currentEl.current) return;
      const to = event.relatedTarget as Node | null;
      if (to && currentEl.current.contains(to)) return;
      hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (!target.matches?.(':focus-visible')) return;
      const found = tooltipFor(target);
      if (found) { hide(); show(found.el, found.text); }
    };
    const onPointerDown = (event: PointerEvent) => {
      hide();
      if (event.pointerType !== 'touch') return;
      const found = tooltipFor(event.target);
      if (!found) return;
      timer.current = setTimeout(() => {
        show(found.el, found.text);
        timer.current = setTimeout(hide, TOUCH_SHOW_MS);
      }, LONG_PRESS_MS);
    };
    const onPointerUp = (event: PointerEvent) => {
      // A short tap is a normal tap: cancel the pending long-press tooltip.
      if (event.pointerType === 'touch' && !currentEl.current) clearTimer();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };

    document.addEventListener('pointerover', onPointerOver);
    document.addEventListener('pointerout', onPointerOut);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      clearTimer();
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerout', onPointerOut);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, []);

  // Above the control, centred; below it when there's no room above; kept inside the screen.
  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return;
    const { width, height } = tipRef.current.getBoundingClientRect();
    const r = tip.rect;
    let top = r.top - height - 6;
    if (top < 6) top = r.bottom + 6;
    const left = Math.min(Math.max(6, r.left + r.width / 2 - width / 2), window.innerWidth - width - 6);
    setPos({ top, left });
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? 'visible' : 'hidden', maxWidth: 260 }}
      className="z-[1100] pointer-events-none px-2 py-1 rounded-md bg-slate-900 text-white text-xs font-medium leading-snug shadow-lg whitespace-normal break-words"
    >
      {tip.text}
    </div>,
    document.body,
  );
}

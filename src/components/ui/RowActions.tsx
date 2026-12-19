import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

/** One entry in a row's "⋯" menu. Leave an action out (or set hidden) when it doesn't apply to the row. */
export interface RowAction {
  label: string;
  /** Remix Icon class, e.g. 'ri-printer-line'. */
  icon: string;
  onClick: () => void;
  /** Destructive actions (delete, deactivate...) are listed last, in red, below a divider. */
  danger?: boolean;
  disabled?: boolean;
  hidden?: boolean;
}

interface RowActionsProps {
  actions: (RowAction | false | null | undefined)[];
  /** Name of the "⋯" button, read out by screen readers and shown as its tooltip. */
  label?: string;
}

const MENU_WIDTH = 208;
const GAP = 4;

/**
 * The "⋯" button at the end of a table row. It opens a small menu listing the row's actions with
 * their names. The menu is drawn over the page (not clipped by scrolling tables), opens upwards
 * near the bottom of the screen, and closes on a choice, an outside click, Esc or scrolling.
 */
export default function RowActions({ actions, label = 'More actions' }: RowActionsProps) {
  const visible = actions.filter((a): a is RowAction => Boolean(a) && !(a as RowAction).hidden);
  const regular = visible.filter((a) => !a.danger);
  const danger = visible.filter((a) => a.danger);

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback((returnFocus = false) => {
    setOpen(false);
    setPos(null);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  // Place the menu next to the button: right-aligned, below it, or above it when there's no room.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !menuRef.current) return;
    const b = buttonRef.current.getBoundingClientRect();
    const menuHeight = menuRef.current.offsetHeight;
    const roomBelow = window.innerHeight - b.bottom;
    const top = roomBelow >= menuHeight + GAP + 8 || b.top < menuHeight + GAP + 8
      ? b.bottom + GAP
      : b.top - menuHeight - GAP;
    const left = Math.min(Math.max(8, b.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - 8);
    setPos({ top: Math.max(8, top), left });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(true); };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      close();
    };
    const onResize = () => close();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, close]);

  if (visible.length === 0) return null;

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1) % items.length].focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length].focus(); }
    else if (event.key === 'Home') { event.preventDefault(); items[0].focus(); }
    else if (event.key === 'End') { event.preventDefault(); items[items.length - 1].focus(); }
    else if (event.key === 'Tab') close();
  };

  const choose = (action: RowAction) => {
    close();
    action.onClick();
  };

  const item = (action: RowAction) => (
    <button
      key={action.label}
      type="button"
      role="menuitem"
      disabled={action.disabled}
      onClick={(event) => { event.stopPropagation(); choose(action); }}
      className={`w-full flex items-center gap-2.5 px-3 py-2 text-left text-sm font-medium rounded-lg transition-colors cursor-pointer outline-none disabled:opacity-40 disabled:cursor-not-allowed ${
        action.danger
          ? 'text-red-600 hover:bg-red-50 focus-visible:bg-red-50'
          : 'text-slate-700 hover:bg-slate-100 focus-visible:bg-slate-100'
      }`}
    >
      <i className={`${action.icon} text-base leading-none ${action.danger ? 'text-red-500' : 'text-slate-400'}`} aria-hidden="true"></i>
      <span className="truncate">{action.label}</span>
    </button>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        data-tooltip={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => { event.stopPropagation(); if (open) close(); else setOpen(true); }}
        className={`w-8 h-8 flex items-center justify-center rounded-lg transition-all cursor-pointer ${
          open ? 'bg-indigo-50 text-indigo-600' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
        }`}
      >
        <i className="ri-more-fill text-lg leading-none" aria-hidden="true"></i>
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          onClick={(event) => event.stopPropagation()}
          style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: MENU_WIDTH, visibility: pos ? 'visible' : 'hidden' }}
          className="z-[1000] bg-white border border-slate-200 rounded-xl p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.16)]"
        >
          {regular.map(item)}
          {danger.length > 0 && regular.length > 0 && <div className="my-1 h-px bg-slate-100" role="separator"></div>}
          {danger.map(item)}
        </div>,
        document.body,
      )}
    </>
  );
}

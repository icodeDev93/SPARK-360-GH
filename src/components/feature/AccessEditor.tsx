import { ALL_PERMISSIONS, NEVER_FOR_CASHIER } from '@/hooks/useAuth';
import { permissionLabel } from '@/lib/restaurantLabels';
import {
  ACCESS_LEVELS, EXTRA_PERMISSIONS, isLevelPage, levelAllowed, levelChanges, levelOf, withDependencies,
  type AccessLevel,
} from '@/lib/accessLevels';

/** Marks a key that one person has different from their role (Users → Edit). */
export type AccessMark = 'custom' | 'revoked' | null;

interface AccessEditorProps {
  has: (key: string) => boolean;
  /** Receives every key to switch on or off; Approve and Refunds & returns are kept together. */
  onChange: (changes: Record<string, boolean>) => void;
  /** Attendant level: payroll is locked and some levels are not possible. */
  attendant?: boolean;
  isRestaurant?: boolean;
  readOnly?: boolean;
  compact?: boolean;
  mark?: (key: string) => AccessMark;
}

const MARK_TAG: Record<'custom' | 'revoked', { text: string; cls: string }> = {
  custom:  { text: 'Just this person', cls: 'bg-emerald-100 text-emerald-700' },
  revoked: { text: 'Turned off for this person', cls: 'bg-red-100 text-red-600' },
};

function Tag({ mark }: { mark: AccessMark }) {
  if (!mark) return null;
  return <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap ${MARK_TAG[mark].cls}`}>{MARK_TAG[mark].text}</span>;
}

export default function AccessEditor({ has, onChange, attendant, isRestaurant, readOnly, compact, mark }: AccessEditorProps) {
  const change = (changes: Record<string, boolean>) => { if (!readOnly) onChange(withDependencies(changes)); };
  const pageMark = (key: string): AccessMark => {
    if (!mark) return null;
    const marks = [key, `${key}.edit`, `${key}.delete`].map(mark).filter(Boolean);
    return marks.includes('revoked') ? 'revoked' : marks.includes('custom') ? 'custom' : null;
  };
  const pages = ALL_PERMISSIONS.filter((perm) => perm.key !== 'kitchen' || isRestaurant);
  const gap = compact ? 'gap-2' : 'gap-3';

  return (
    <div className={compact ? 'space-y-4' : 'space-y-6 mb-6'}>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">Pages</p>
        <div className={`grid grid-cols-1 sm:grid-cols-2 ${gap}`}>
          {pages.map((perm) => {
            const label = permissionLabel(perm.key, perm.label, isRestaurant);
            if (attendant && NEVER_FOR_CASHIER.includes(perm.key)) {
              return (
                <div key={perm.key} className="flex items-center gap-3 p-3.5 rounded-xl border border-slate-100 bg-slate-50 select-none" title="Not available for attendants">
                  <span className="w-8 h-8 flex items-center justify-center rounded-lg flex-shrink-0 bg-slate-100 text-slate-300">
                    <i className={`${perm.icon} text-sm`}></i>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-400">{label}</span>
                    <span className="block text-[11px] text-slate-400">Not available for attendants</span>
                  </span>
                  <i className="ri-lock-line text-slate-300 ml-auto"></i>
                </div>
              );
            }

            if (isLevelPage(perm.key)) {
              const page = perm.key;
              const current = levelOf(has, page);
              const on = current !== 'none';
              return (
                <div key={page} className={`p-3 rounded-xl border sm:col-span-2 ${on ? 'bg-indigo-50/60 border-indigo-200' : 'bg-white border-slate-100'}`}>
                  <div className="flex items-center gap-3 mb-2.5">
                    <span className={`w-8 h-8 flex items-center justify-center rounded-lg flex-shrink-0 ${on ? 'bg-indigo-100 text-indigo-600' : 'bg-slate-100 text-slate-400'}`}>
                      <i className={`${perm.icon} text-sm`}></i>
                    </span>
                    <span className={`text-sm font-semibold ${on ? 'text-indigo-800' : 'text-slate-600'}`}>{label}</span>
                    <span className="ml-auto"><Tag mark={pageMark(page)} /></span>
                  </div>
                  <div role="radiogroup" aria-label={`${label} access`} className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {ACCESS_LEVELS.map(({ level, label: levelLabel, hint }) => {
                      const allowed = levelAllowed(page, level, !!attendant);
                      const selected = current === level;
                      return (
                        <button
                          key={level}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={readOnly || !allowed}
                          title={allowed ? hint : 'Attendants can’t do this. Use a manager-level role.'}
                          onClick={() => change(levelChanges(page, level as AccessLevel))}
                          className={`px-2 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                            selected
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : allowed
                                ? 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300'
                                : 'bg-slate-50 border-slate-100 text-slate-300'
                          } ${readOnly || !allowed ? 'cursor-default' : 'cursor-pointer'}`}
                        >
                          {!allowed && <i className="ri-lock-line mr-1"></i>}
                          {levelLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            const checked = has(perm.key);
            return (
              <button
                type="button"
                key={perm.key}
                disabled={readOnly}
                onClick={() => change({ [perm.key]: !checked })}
                aria-pressed={checked}
                className={`flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all select-none ${readOnly ? 'cursor-default' : 'cursor-pointer'} ${
                  checked ? 'bg-indigo-50 border-indigo-200' : 'bg-white border-slate-100 hover:border-slate-200'
                }`}
              >
                <span className={`w-5 h-5 flex-shrink-0 rounded flex items-center justify-center border-2 transition-all ${
                  checked ? 'bg-indigo-600 border-indigo-600' : 'bg-white border-slate-300'
                }`}>
                  {checked && <i className="ri-check-line text-white text-xs"></i>}
                </span>
                <span className={`w-8 h-8 flex items-center justify-center rounded-lg flex-shrink-0 ${
                  checked ? 'bg-indigo-100 text-indigo-600' : 'bg-slate-100 text-slate-400'
                }`}>
                  <i className={`${perm.icon} text-sm`}></i>
                </span>
                <span className={`text-sm font-semibold flex-1 ${checked ? 'text-indigo-800' : 'text-slate-600'}`}>{label}</span>
                <Tag mark={mark?.(perm.key) ?? null} />
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-2">Extra rights</p>
        <div className={`grid grid-cols-1 sm:grid-cols-3 ${gap}`}>
          {EXTRA_PERMISSIONS.map((extra) => {
            if (attendant && NEVER_FOR_CASHIER.includes(extra.key)) {
              return (
                <div key={extra.key} className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-100 bg-slate-50 select-none" title="Not available for attendants">
                  <i className="ri-lock-line text-slate-300 mt-0.5"></i>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-400">
                      <i className={`${extra.icon} text-sm`}></i>
                      {extra.label}
                    </span>
                    <span className="block text-[11px] text-slate-400 mt-0.5 leading-snug">
                      {extra.key === 'void-sales' ? 'Attendants always ask, with a reason, and a manager or the owner approves.' : 'Only managers and owners approve refunds and returns.'}
                    </span>
                  </span>
                </div>
              );
            }
            const checked = has(extra.key);
            return (
              <button
                type="button"
                key={extra.key}
                disabled={readOnly}
                onClick={() => change({ [extra.key]: !checked })}
                aria-pressed={checked}
                className={`flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all select-none ${readOnly ? 'cursor-default' : 'cursor-pointer'} ${
                  checked ? 'bg-indigo-50 border-indigo-200' : 'bg-white border-slate-100 hover:border-slate-200'
                }`}
              >
                <span className={`w-5 h-5 mt-0.5 flex-shrink-0 rounded flex items-center justify-center border-2 transition-all ${
                  checked ? 'bg-indigo-600 border-indigo-600' : 'bg-white border-slate-300'
                }`}>
                  {checked && <i className="ri-check-line text-white text-xs"></i>}
                </span>
                <span className="min-w-0">
                  <span className={`flex flex-wrap items-center gap-1.5 text-sm font-semibold ${checked ? 'text-indigo-800' : 'text-slate-600'}`}>
                    <i className={`${extra.icon} text-sm`}></i>
                    {extra.label}
                    <Tag mark={mark?.(extra.key) ?? null} />
                  </span>
                  <span className="block text-[11px] text-slate-500 mt-0.5 leading-snug">{extra.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Why a refund or return is needed. Always required: staff send it to the approver, and people who
 * can refund themselves have it kept in the Activity Log.
 */
export default function ReasonField({ value, onChange, error, forApprover }: {
  value: string;
  onChange: (value: string) => void;
  error: string;
  /** True when the reason goes to the person approving; false when it is only kept in the log. */
  forApprover: boolean;
}) {
  return (
    <label className="block mb-3">
      <span className="block text-xs font-semibold text-slate-600 mb-1">
        Reason <span className="font-normal text-slate-400">{forApprover ? '(the approver sees this)' : '(kept in the Activity Log)'}</span>
      </span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
        maxLength={300}
        placeholder="e.g. Customer brought it back unopened, wrong size"
        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 outline-none focus:border-indigo-400 resize-none"
      />
      {error && <span className="block text-xs text-red-600 mt-1">{error}</span>}
    </label>
  );
}

export const REASON_MISSING = 'Say why, so there is a record of what happened.';

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api';
import { useBusiness } from '@/contexts/BusinessContext';
import { isoDate } from '@/lib/payrollCalc';

type RunRow = { id: string; label: string; status: string; period_end: string; total_net: number | string };
type SettingsRow = { pay_cycle: string; payday: number };

const fmt = (n: number) => `₵${n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Dashboard reminder for people with payroll access: runs waiting for approval or payment,
 *  and an upcoming monthly payday with no pay run started. Renders nothing otherwise. */
export default function PayrollDue() {
  const { activeBusinessId } = useBusiness();
  const [message, setMessage] = useState<{ text: string; tone: 'amber' | 'indigo' } | null>(null);

  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (!activeBusinessId) return;
      const today = new Date();
      const monthStart = isoDate(new Date(today.getFullYear(), today.getMonth(), 1));
      const [runsRes, settingsRes] = await Promise.all([
        api.from('payroll_runs').select('id,label,status,period_end,total_net').eq('business_id', activeBusinessId).neq('status', 'cancelled').gte('period_end', monthStart),
        api.from('payroll_settings').select('pay_cycle,payday').eq('business_id', activeBusinessId).maybeSingle(),
      ]);
      if (!alive || runsRes.error) return;
      const runs = (runsRes.data ?? []) as RunRow[];
      const approved = runs.filter((r) => r.status === 'approved');
      const drafts = runs.filter((r) => r.status === 'draft');
      if (approved.length > 0) {
        const total = approved.reduce((s, r) => s + Number(r.total_net || 0), 0);
        setMessage({ tone: 'amber', text: `${approved.length === 1 ? approved[0].label : `${approved.length} pay runs`} approved: ${fmt(total)} still to pay` });
        return;
      }
      if (drafts.length > 0) {
        setMessage({ tone: 'indigo', text: `${drafts.length === 1 ? drafts[0].label : `${drafts.length} pay runs`} waiting for approval` });
        return;
      }
      const settings = settingsRes.data as SettingsRow | null;
      if (settings?.pay_cycle === 'monthly') {
        const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
        const payday = new Date(today.getFullYear(), today.getMonth(), Math.min(settings.payday, lastDay));
        const daysLeft = Math.round((payday.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);
        const monthEnd = isoDate(new Date(today.getFullYear(), today.getMonth() + 1, 0));
        const covered = runs.some((r) => r.period_end <= monthEnd);
        if (!covered && daysLeft >= 0 && daysLeft <= 5) {
          setMessage({ tone: 'indigo', text: daysLeft === 0 ? 'Payday is today: no pay run started yet' : `Payday in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}: no pay run started yet` });
          return;
        }
      }
      setMessage(null);
    };
    run().catch(() => { /* a reminder only: stay quiet on failure */ });
    return () => { alive = false; };
  }, [activeBusinessId]);

  if (!message) return null;
  return (
    <Link
      to="/payroll"
      className={`flex items-center justify-between gap-3 rounded-xl px-5 py-3 mb-6 border transition-colors ${
        message.tone === 'amber' ? 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100' : 'bg-indigo-50 border-indigo-100 text-indigo-900 hover:bg-indigo-100'
      }`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <i className="ri-money-dollar-box-line text-lg flex-shrink-0"></i>
        <span className="text-sm font-semibold truncate">Payroll · {message.text}</span>
      </span>
      <span className="text-sm font-bold whitespace-nowrap flex items-center gap-1">Open<i className="ri-arrow-right-s-line"></i></span>
    </Link>
  );
}

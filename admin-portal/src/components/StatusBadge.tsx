import { motion } from 'framer-motion';
import type { BookingStatus } from '../types';

const STATUS_STYLES: Record<BookingStatus, { label: string; classes: string; dot: string }> = {
  pending: {
    label: 'Pending Confirmation',
    classes: 'border-amber-200 bg-amber-50 text-amber-800',
    dot: 'bg-amber-500',
  },
  confirmed: {
    label: 'Confirmed',
    classes: 'border-blue-200 bg-blue-50 text-blue-800',
    dot: 'bg-blue-600',
  },
  assigned: {
    label: 'Driver Assigned',
    classes: 'border-indigo-200 bg-indigo-50 text-indigo-800',
    dot: 'bg-indigo-600',
  },
  in_progress: {
    label: 'Trip Started',
    classes: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    dot: 'bg-emerald-500 animate-pulse',
  },
  completed: {
    label: 'Completed',
    classes: 'border-slate-200 bg-slate-100 text-slate-700',
    dot: 'bg-slate-600',
  },
  cancelled: {
    label: 'Cancelled',
    classes: 'border-slate-200 bg-slate-100 text-slate-500',
    dot: 'bg-slate-400',
  },
  rejected: {
    label: 'Not Available',
    classes: 'border-rose-200 bg-rose-50 text-rose-700',
    dot: 'bg-rose-500',
  },
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  const meta = STATUS_STYLES[status] || STATUS_STYLES.pending;
  return (
    <motion.span
      key={status}
      initial={{ scale: 0.94, opacity: 0.7 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.2 }}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${meta.classes}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </motion.span>
  );
}

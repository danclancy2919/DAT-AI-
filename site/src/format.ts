import type { LoadStatus } from '../../shared/types';

export const STATUS_LABELS: Record<LoadStatus, string> = {
  found: 'Found',
  queued: 'Needs approval',
  approved: 'Approved',
  sent: 'Email sent',
  replied: 'Replied',
  no_email: 'No email — call',
  skipped: 'Skipped',
  failed: 'Failed',
};

export const money = (n: number | null): string => (n === null ? '—' : `$${Math.round(n).toLocaleString('en-US')}`);
export const rpmText = (n: number | null): string => (n === null ? '—' : `$${n.toFixed(2)}/mi`);

export function relativeTime(iso: string | null, now: Date): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function localMidnightIso(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
}

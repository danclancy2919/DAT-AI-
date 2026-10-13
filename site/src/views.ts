import type { LoadDetail, LoadStatus, StoredLoad } from '../../shared/types';
import { h, type Child } from './dom';
import { money, rpmText, STATUS_LABELS } from './format';

export interface LoadActions {
  onApprove?: (load: StoredLoad) => void;
  onSkip?: (load: StoredLoad) => void;
}

export const statusChip = (status: LoadStatus) => h('span', { class: `chip chip-${status}` }, STATUS_LABELS[status]);

const fact = (label: string, value: string) =>
  h('div', { class: 'fact' }, h('span', { class: 'fact-label' }, label), h('span', { class: 'fact-value' }, value));

function brokerLine(l: StoredLoad): string {
  return [
    l.brokerName ?? 'Unknown broker',
    l.brokerMc ? `MC ${l.brokerMc}` : null,
    l.creditScore !== null ? `credit ${l.creditScore}` : null,
    l.daysToPay !== null ? `pays in ${l.daysToPay} d` : null,
  ].filter(Boolean).join(' · ');
}

const RESEND_QUESTION = 'Gmail may already have delivered this email. Check your Sent folder. Send it again?';

/**
 * Buttons for a load. Retry is offered only where the reason for the failure is shown (the detail page), and when
 * that reason says Gmail may have delivered the email anyway, Retry asks before sending it again.
 */
function actionButtons(load: StoredLoad, actions: LoadActions, retry: false | { confirmFirst: boolean }): Child[] {
  const canApprove = load.status === 'queued' || (load.status === 'failed' && retry !== false);
  const canSkip = ['found', 'queued', 'approved', 'failed'].includes(load.status);
  const approve = () => {
    if (load.status === 'failed' && retry !== false && retry.confirmFirst && !window.confirm(RESEND_QUESTION)) return;
    actions.onApprove?.(load);
  };
  return [
    canApprove && h('button', { class: 'btn primary', type: 'button', onclick: approve }, load.status === 'failed' ? 'Retry' : 'Send email'),
    canSkip && h('button', { class: 'btn', type: 'button', onclick: () => actions.onSkip?.(load) }, 'Skip'),
  ];
}

export function renderLoadCard(load: StoredLoad, actions: LoadActions = {}): HTMLElement {
  return h('article', { class: 'card' },
    h('div', { class: 'card-head' },
      h('a', { class: 'card-title', href: `#/load/${load.id}` }, `${load.origin} → ${load.destination}`),
      statusChip(load.status)),
    h('div', { class: 'facts' },
      fact('Rate', money(load.rate)),
      fact('RPM', rpmText(load.rpm)),
      fact('Miles', load.miles === null ? '—' : load.miles.toLocaleString('en-US')),
      fact('Equipment', load.equipment ?? '—'),
      fact('Pickup', load.pickupDate ?? '—')),
    h('div', { class: 'broker' }, brokerLine(load)),
    load.status === 'failed' && h('p', { class: 'muted' }, 'Failed — open it to see why before retrying'),
    h('div', { class: 'row-actions' }, ...actionButtons(load, actions, false)));
}

export function renderLoadDetail(detail: LoadDetail, actions: LoadActions = {}): HTMLElement {
  const { load, emails, replies } = detail;
  const mayHaveBeenDelivered = (emails[emails.length - 1]?.error ?? '').includes('Sent folder');
  const emailBlocks = emails.length === 0
    ? [h('p', { class: 'muted' }, 'No email sent yet.')]
    : emails.map((e) => h('section', { class: 'email' },
        h('h4', {}, e.subject),
        h('p', { class: 'meta' }, `${e.status === 'sent' ? 'Sent' : 'Failed'} ${new Date(e.sentAt).toLocaleString()}`),
        e.error && h('p', { class: 'error-text' }, e.error),
        h('pre', {}, e.body)));
  const replyBlocks = replies.length === 0
    ? [h('p', { class: 'muted' }, 'No replies yet.')]
    : replies.map((r) => h('section', { class: 'reply' },
        h('h4', {}, r.fromAddress),
        h('p', { class: 'meta' }, [
          new Date(r.receivedAt).toLocaleString(),
          r.hintRate !== null ? `rate mentioned: $${r.hintRate.toLocaleString('en-US')}` : null,
          r.hintPickup ? `pickup mentioned: ${r.hintPickup}` : null,
        ].filter(Boolean).join(' · ')),
        h('pre', {}, r.bodyText)));

  return h('div', { class: 'detail' },
    h('a', { class: 'back', href: '#/matches' }, '← All loads'),
    h('div', { class: 'card-head' }, h('h2', {}, `${load.origin} → ${load.destination}`), statusChip(load.status)),
    h('div', { class: 'facts' },
      fact('Rate', money(load.rate)),
      fact('RPM', rpmText(load.rpm)),
      fact('Miles', load.miles === null ? '—' : load.miles.toLocaleString('en-US')),
      fact('Deadhead', load.deadheadMiles === null ? '—' : `${load.deadheadMiles} mi`),
      fact('Equipment', load.equipment ?? '—'),
      fact('Weight', load.weight === null ? '—' : `${load.weight.toLocaleString('en-US')} lb`),
      fact('Pickup', load.pickupDate ?? '—'),
      fact('DAT ref', load.datLoadId)),
    h('h3', {}, 'Broker'),
    h('div', { class: 'broker' }, brokerLine(load)),
    h('div', { class: 'broker' }, `Email: ${load.brokerEmail ?? '—'} · Phone: ${load.brokerPhone ?? '—'}`),
    h('div', { class: 'row-actions' }, ...actionButtons(load, actions, { confirmFirst: mayHaveBeenDelivered })),
    h('h3', {}, 'Emails'), ...emailBlocks,
    h('h3', {}, 'Replies'), ...replyBlocks);
}

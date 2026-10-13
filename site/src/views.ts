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

function actionButtons(load: StoredLoad, actions: LoadActions): Child[] {
  const canApprove = load.status === 'queued' || load.status === 'failed';
  const canSkip = ['found', 'queued', 'approved', 'failed'].includes(load.status);
  return [
    canApprove && h('button', { class: 'btn primary', type: 'button', onclick: () => actions.onApprove?.(load) }, load.status === 'failed' ? 'Retry' : 'Send email'),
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
    h('div', { class: 'row-actions' }, ...actionButtons(load, actions)));
}

export function renderLoadDetail(detail: LoadDetail, actions: LoadActions = {}): HTMLElement {
  const { load, emails, replies } = detail;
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
    h('div', { class: 'row-actions' }, ...actionButtons(load, actions)),
    h('h3', {}, 'Emails'), ...emailBlocks,
    h('h3', {}, 'Replies'), ...replyBlocks);
}

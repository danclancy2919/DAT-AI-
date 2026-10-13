// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderLoadCard, renderLoadDetail } from '../../site/src/views';
import { makeLoad } from '../helpers';
import type { LoadDetail, StoredLoad } from '../../shared/types';

const stored = (over: Partial<StoredLoad> = {}): StoredLoad => ({
  ...makeLoad(), id: 7, rpm: 3, status: 'queued', foundAt: '2026-10-12T15:00:00.000Z', ...over,
});

describe('renderLoadCard', () => {
  it('shows route, rate, rpm, broker details and a link to the load', () => {
    const card = renderLoadCard(stored());
    expect(card.textContent).toContain('Atlanta, GA');
    expect(card.textContent).toContain('Dallas, TX');
    expect(card.textContent).toContain('$2,400');
    expect(card.textContent).toContain('$3.00/mi');
    expect(card.textContent).toContain('MC 123456');
    expect(card.textContent).toContain('credit 90');
    expect(card.querySelector('a')!.getAttribute('href')).toBe('#/load/7');
  });

  it('offers Send/Skip for queued, Retry for failed, nothing for sent', () => {
    const labels = (s: StoredLoad) => [...renderLoadCard(s).querySelectorAll('button')].map((b) => b.textContent);
    expect(labels(stored({ status: 'queued' }))).toEqual(['Send email', 'Skip']);
    expect(labels(stored({ status: 'failed' }))).toEqual(['Retry', 'Skip']);
    expect(labels(stored({ status: 'sent' }))).toEqual([]);
  });

  it('calls the action callbacks', () => {
    const onApprove = vi.fn();
    const onSkip = vi.fn();
    const load = stored();
    const card = renderLoadCard(load, { onApprove, onSkip });
    const [approve, skip] = [...card.querySelectorAll('button')];
    approve.click();
    skip.click();
    expect(onApprove).toHaveBeenCalledWith(load);
    expect(onSkip).toHaveBeenCalledWith(load);
  });

  it('renders broker-supplied HTML as plain text (no injected elements)', () => {
    const evil = '<img src=x onerror="alert(1)">';
    const card = renderLoadCard(stored({ brokerName: evil, equipment: evil, origin: `${evil}, GA` }));
    expect(card.querySelector('img')).toBeNull();
    expect(card.textContent).toContain(evil);
  });

  it('shows dashes for unknown values instead of NaN or undefined', () => {
    const card = renderLoadCard(stored({ rate: null, rpm: null, miles: null, equipment: null, pickupDate: null, brokerName: null, brokerMc: null, creditScore: null, daysToPay: null }));
    expect(card.textContent).not.toMatch(/NaN|undefined|null/);
  });
});

describe('renderLoadDetail', () => {
  it('renders emails and replies as text, never as HTML', () => {
    const detail: LoadDetail = {
      load: stored({ status: 'replied' }),
      emails: [{ id: 1, loadId: 7, gmailMessageId: 'm', gmailThreadId: 't', subject: '<b>Subj</b>', body: '<script>alert(1)</script>', sentAt: '2026-10-12T15:00:00.000Z', status: 'sent', error: null }],
      replies: [{ id: 1, emailId: 1, gmailMessageId: 'r', fromAddress: '<i>x</i>@evil.example', receivedAt: '2026-10-12T16:00:00.000Z', bodyText: '<img src=x onerror=alert(1)> $2,400', hintRate: 2400, hintPickup: null }],
    };
    const el = renderLoadDetail(detail);
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('b')).toBeNull();
    expect(el.textContent).toContain('<script>alert(1)</script>');
    expect(el.textContent).toContain('2,400');
  });

  it('shows a failed email error and the empty states', () => {
    const failed: LoadDetail = {
      load: stored({ status: 'failed' }),
      emails: [{ id: 1, loadId: 7, gmailMessageId: null, gmailThreadId: null, subject: 's', body: 'b', sentAt: '2026-10-12T15:00:00.000Z', status: 'failed', error: 'Gmail said no' }],
      replies: [],
    };
    const el = renderLoadDetail(failed);
    expect(el.textContent).toContain('Gmail said no');
    expect(el.textContent).toContain('No replies yet');
    expect(renderLoadDetail({ load: stored(), emails: [], replies: [] }).textContent).toContain('No email sent yet');
  });
});

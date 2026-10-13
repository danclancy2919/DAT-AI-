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

  it('offers Send/Skip for queued, only Skip for failed, nothing for sent', () => {
    const labels = (s: StoredLoad) => [...renderLoadCard(s).querySelectorAll('button')].map((b) => b.textContent);
    expect(labels(stored({ status: 'queued' }))).toEqual(['Send email', 'Skip']);
    expect(labels(stored({ status: 'failed' }))).toEqual(['Skip']);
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

describe('Retry safety (final fix I2)', () => {
  const failedEmail = (error: string) => ({
    id: 1, loadId: 7, gmailMessageId: null, gmailThreadId: null, subject: 's', body: 'b',
    sentAt: '2026-10-12T15:00:00.000Z', status: 'failed' as const, error,
  });
  const retryButton = (el: HTMLElement) => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Retry');

  it('a failed card has no Retry button, only Skip and a hint to open it', () => {
    const card = renderLoadCard(stored({ status: 'failed' }), { onApprove: vi.fn(), onSkip: vi.fn() });
    expect(retryButton(card)).toBeUndefined();
    expect(card.textContent).toContain('Failed — open it to see why before retrying');
    expect(card.querySelector('.muted')?.textContent).toBe('Failed — open it to see why before retrying');
  });

  it('detail Retry after a possibly-delivered email asks first and sends only when confirmed', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    try {
      const onApprove = vi.fn();
      const detail: LoadDetail = { load: stored({ status: 'failed' }), emails: [failedEmail('Not confirmed — Gmail may have delivered it. Check your Gmail Sent folder before retrying.')], replies: [] };
      const el = renderLoadDetail(detail, { onApprove });
      retryButton(el)!.click();
      expect(confirm).toHaveBeenCalledWith('Gmail may already have delivered this email. Check your Sent folder. Send it again?');
      expect(onApprove).not.toHaveBeenCalled();
      confirm.mockReturnValue(true);
      retryButton(el)!.click();
      expect(onApprove).toHaveBeenCalledTimes(1);
      expect(onApprove).toHaveBeenCalledWith(detail.load);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a plain failure retries without asking', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    try {
      const onApprove = vi.fn();
      const el = renderLoadDetail({ load: stored({ status: 'failed' }), emails: [failedEmail('Gmail API 403: quota')], replies: [] }, { onApprove });
      retryButton(el)!.click();
      expect(confirm).not.toHaveBeenCalled();
      expect(onApprove).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

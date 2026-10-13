import type { ExtConfig } from '../config';
import type { LocalState } from './localState';
import type { CycleResult } from './types';

export interface PopupStatus {
  configured: boolean;
  apiBase: string;
  paused: boolean;
  mode: string | null;
  cap: number | null;
  sentToday: number;
  lastScanAt: string | null;
  lastResult: CycleResult | null;
  outbox: number;
  gmail: 'signed-in' | 'needs-sign-in';
}

export function buildStatus(state: LocalState, cfg: ExtConfig, gmail: PopupStatus['gmail'], now: Date): PopupStatus {
  const sentToday = state.sendLog.filter((e) => new Date(e.sentAt).toDateString() === now.toDateString()).length;
  return {
    configured: Boolean(cfg.apiBase && cfg.accessKey),
    apiBase: cfg.apiBase,
    paused: state.paused,
    mode: state.settingsCache?.mode ?? null,
    cap: state.settingsCache?.dailySendCap ?? null,
    sentToday,
    lastScanAt: state.lastScanAt,
    lastResult: state.lastResult,
    outbox: state.outbox.length,
    gmail,
  };
}

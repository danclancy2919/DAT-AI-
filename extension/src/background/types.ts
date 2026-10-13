import type { ScannedLoad } from '../../../shared/types';

/** What the DAT page reader returns for one scan. */
export interface DatRead {
  loads: ScannedLoad[];
  /** How many DAT search/detail responses the page reader has captured since the tab loaded. */
  payloadsSeen: number;
}

export interface AppNotification {
  title: string;
  message: string;
  /** Dashboard hash route, e.g. "#/load/5". */
  path: string;
}

export interface CycleResult {
  skipped?: string;
  scanned: number;
  rejected: number;
  newMatches: number;
  emailed: number;
  replies: number;
  needsGmailSignIn: boolean;
  errors: string[];
}

export function blankResult(over: Partial<CycleResult> = {}): CycleResult {
  return { scanned: 0, rejected: 0, newMatches: 0, emailed: 0, replies: 0, needsGmailSignIn: false, errors: [], ...over };
}

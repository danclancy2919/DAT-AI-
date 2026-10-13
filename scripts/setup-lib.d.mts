export function parseD1DatabaseId(text: string): string | null;
export function setDatabaseId(tomlText: string, id: string): string;
export function isDatabaseConfigured(tomlText: string): boolean;
export function parseWorkerUrl(text: string): string | null;
export function randomHex(bytes?: number): string;
export function randomNtfyTopic(): string;
export function validateOAuthClientId(s: string): boolean;
export function mergeBuildConfig(existing: Record<string, any> | null, patch: Record<string, any>): Record<string, any>;
export function settingsPatch(
  current: Record<string, any>,
  answers: { name?: string; company?: string; mc?: string; phone?: string; ntfyTopic?: string },
): Record<string, any>;
export function buildSummary(state: {
  extensionId: string;
  workerUrl: string;
  accessKey: string;
  ntfyTopic: string;
  profileName?: string;
  extensionDir?: string;
  showSecret?: unknown;
  stateFile?: string;
}): string;
export function findD1DatabaseByName(text: string, name: string): string | null;
export function isWhoamiSignedIn(text: string): boolean;
export function extensionIdFromKey(key: string): string | null;
export class StepError extends Error {}
export class InputEndedError extends StepError {}
export class InterruptedError extends Error {}
export function parseSetupArgs(argv: string[], env?: Record<string, string | undefined>): {
  dryRun: boolean; skipDeploy: boolean; showKey: boolean;
  oauthClientId: string | null; datMatch: string | null; stateFile: string | null;
};
export function applyOauthOverride(state: { oauthClientId?: string; done: Record<string, boolean> }, id: string): boolean;
export function validateDatMatch(pattern: string): boolean;
export function normalizeSiteOrigin(input: string): string | null;
export function secretListHas(text: string, name: string): boolean | null;
export function explainWranglerFailure(output: string): string | null;
export function describeVerifyFailure(last: { status?: number; body?: string; error?: string }): string;
export function reconcileDatabase(tomlText: string, stateId?: string | null):
  { action: 'ok' | 'restore'; id: string } | { action: 'create' } | { action: 'conflict'; tomlId: string; stateId: string };
export function resolveAccessKey(deps: {
  listSecrets: () => string | null;
  verifyKey: (key: string) => Promise<{ ok: boolean; detail?: string }>;
  ask: (question: string) => Promise<string>;
  say: (line: string) => void;
  generate: () => string;
}): Promise<{ key: string; existing: boolean; rotated: boolean }>;
export function createAsk(io: { createInterface: (opts: any) => any; input: unknown; output: unknown }): (question: string) => Promise<string>;

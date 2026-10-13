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
}): string;
export function findD1DatabaseByName(text: string, name: string): string | null;
export function isWhoamiSignedIn(text: string): boolean;
export function extensionIdFromKey(key: string): string | null;

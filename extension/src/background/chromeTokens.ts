import { GmailAuthError, type TokenProvider } from './gmail';

export const chromeTokenProvider: TokenProvider = {
  getToken(interactive) {
    return new Promise<string>((resolve, reject) => {
      chrome.identity.getAuthToken({ interactive }, (result) => {
        const err = chrome.runtime.lastError;
        const raw: unknown = result; // a string in the callback form; object form tolerated defensively
        const token = typeof raw === 'string' ? raw : (raw as { token?: string } | undefined)?.token;
        if (err || !token) reject(new GmailAuthError(err?.message ?? 'Not signed in to Gmail'));
        else resolve(token);
      });
    });
  },
  invalidate(token) {
    return new Promise<void>((resolve) => chrome.identity.removeCachedAuthToken({ token }, () => resolve()));
  },
};

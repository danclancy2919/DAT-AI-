import type { ApiClient } from '../../shared/apiClient';
import { ApiError } from '../../shared/apiClient';
import { LOAD_STATUSES, type LoadStatus, type Settings } from '../../shared/types';
import { h } from './dom';
import { STATUS_LABELS, localMidnightIso, relativeTime } from './format';
import { bindRpmSync, formToSettings, previewFor, settingsToForm } from './settingsForm';
import { renderLoadCard, renderLoadDetail } from './views';

export const errorBox = (e: unknown) =>
  h('ul', { class: 'errors' }, ...(e instanceof ApiError ? e.errors : [e instanceof Error ? e.message : String(e)]).map((m) => h('li', {}, m)));

export async function mountStatusBar(el: HTMLElement, api: ApiClient): Promise<void> {
  try {
    const [stats, settings] = await Promise.all([api.stats(localMidnightIso(new Date())), api.getSettings()]);
    el.replaceChildren(
      h('span', {}, `Extension seen: ${relativeTime(stats.lastSeenAt, new Date())}`),
      h('span', {}, `Mode: ${settings.mode}`),
      h('span', {}, `Emails today: ${stats.sentToday} / ${settings.dailySendCap}`),
      h('span', {}, `Loads found: ${stats.total}`));
  } catch (e) {
    el.replaceChildren(errorBox(e));
  }
}

export async function mountMatches(root: HTMLElement, api: ApiClient): Promise<void> {
  const select = h('select', { 'aria-label': 'Filter by status' },
    h('option', { value: '' }, 'All statuses'),
    ...LOAD_STATUSES.map((s) => h('option', { value: s }, STATUS_LABELS[s])));
  const list = h('div', { class: 'cards' });
  root.replaceChildren(h('div', { class: 'toolbar' }, h('h2', {}, 'Loads'), select), list);

  const refresh = async () => {
    list.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    try {
      const loads = await api.listLoads({ status: (select.value || undefined) as LoadStatus | undefined, limit: 200 });
      const act = (fn: (id: number) => Promise<unknown>) => async (l: { id: number }) => {
        try { await fn(l.id); } catch (e) { list.prepend(errorBox(e)); return; }
        await refresh();
      };
      list.replaceChildren(...(loads.length === 0
        ? [h('p', { class: 'muted' }, 'No loads yet. Matches will appear here once the extension finds them.')]
        : loads.map((l) => renderLoadCard(l, { onApprove: act((id) => api.approve(id)), onSkip: act((id) => api.skip(id)) }))));
    } catch (e) {
      list.replaceChildren(errorBox(e));
    }
  };
  select.addEventListener('change', refresh);
  await refresh();
}

export async function mountDetail(root: HTMLElement, api: ApiClient, id: number): Promise<void> {
  root.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  let actionError: HTMLElement | null = null;
  const draw = async () => {
    try {
      const detail = await api.getLoad(id);
      actionError = null;
      // On failure keep the rendered load and show the error above it (at most one box); on success redraw.
      const act = (fn: (id: number) => Promise<unknown>) => async () => {
        try { await fn(id); } catch (e) {
          actionError?.remove();
          actionError = errorBox(e);
          root.prepend(actionError);
          return;
        }
        await draw();
      };
      root.replaceChildren(renderLoadDetail(detail, { onApprove: act((i) => api.approve(i)), onSkip: act((i) => api.skip(i)) }));
    } catch (e) {
      root.replaceChildren(errorBox(e));
    }
  };
  await draw();
}

export async function mountSettings(root: HTMLElement, api: ApiClient): Promise<void> {
  let base: Settings;
  try { base = await api.getSettings(); } catch (e) { root.replaceChildren(errorBox(e)); return; }

  const tpl = document.querySelector<HTMLTemplateElement>('#settings-template')!;
  const form = (tpl.content.cloneNode(true) as DocumentFragment).querySelector<HTMLFormElement>('form')!;
  settingsToForm(form, base);
  bindRpmSync(form);

  const errors = form.querySelector<HTMLUListElement>('#form-errors')!;
  const status = form.querySelector<HTMLElement>('#form-status')!;
  const previewSubject = form.querySelector<HTMLElement>('#preview-subject')!;
  const previewBody = form.querySelector<HTMLElement>('#preview-body')!;
  const updatePreview = () => {
    try { const p = previewFor(form, base); previewSubject.textContent = `Subject: ${p.subject}`; previewBody.textContent = p.body; } catch { /* mid-edit */ }
  };
  form.addEventListener('input', updatePreview);
  updatePreview();

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errors.hidden = true;
    status.textContent = 'Saving…';
    try {
      base = await api.putSettings(formToSettings(form, base));
      settingsToForm(form, base);
      status.textContent = `Saved ${new Date().toLocaleTimeString()}. The extension picks this up on its next scan.`;
    } catch (e) {
      status.textContent = '';
      errors.replaceChildren(...(e instanceof ApiError ? e.errors : [String(e)]).map((m) => h('li', {}, m)));
      errors.hidden = false;
    }
  });
  root.replaceChildren(h('h2', {}, 'Settings'), form);
}

export async function mountLog(root: HTMLElement, api: ApiClient): Promise<void> {
  root.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  try {
    const events = await api.listEvents(100);
    root.replaceChildren(h('h2', {}, 'Activity log'),
      ...(events.length === 0 ? [h('p', { class: 'muted' }, 'Nothing yet.')]
        : events.map((e) => h('div', { class: `log-row log-${e.type}` },
            h('span', { class: 'meta' }, new Date(e.at).toLocaleString()), h('strong', {}, e.type), h('span', {}, e.detail)))));
  } catch (e) {
    root.replaceChildren(errorBox(e));
  }
}

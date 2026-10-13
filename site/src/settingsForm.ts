import type { Settings } from '../../shared/types';
import { renderEmail } from '../../shared/template';

export const EQUIPMENT_OPTIONS = ['Van', 'Reefer', 'Flatbed', 'Step Deck', 'Power Only', 'Box Truck', 'Hotshot'];

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function field(form: HTMLFormElement, name: string): Field {
  const e = form.elements.namedItem(name);
  if (!e || e instanceof RadioNodeList) throw new Error(`settings form is missing field "${name}"`);
  return e as Field;
}

const listFromText = (s: string): string[] => s.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
const linesFromText = (s: string): string[] => s.split(/\n+/).map((x) => x.trim()).filter(Boolean);

/**
 * Split a destinations/origins box into entries. Entries may be separated by new lines, semicolons or commas,
 * and a city entry is written "Dallas, TX" — so a comma-separated token that follows a non-state token
 * with a 2-letter state is glued back onto it. Anything else is passed through for the server to reject.
 */
export function parseLocationList(text: string): string[] {
  const out: string[] = [];
  const isState = (t: string) => /^[A-Za-z]{2}$/.test(t);
  for (const line of text.split(/[\n;]+/)) {
    const tokens = line.split(',').map((t) => t.trim()).filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
      if (isState(tokens[i])) out.push(tokens[i]);
      else if (i + 1 < tokens.length && isState(tokens[i + 1])) { out.push(`${tokens[i]}, ${tokens[i + 1]}`); i++; }
      else out.push(tokens[i]);
    }
  }
  return out;
}

/** '' → null. Non-numeric text is passed through so the server rejects it instead of it silently becoming null. */
function numOrNull(s: string): number | null {
  if (s.trim() === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : (s as unknown as number);
}

const setValue = (form: HTMLFormElement, name: string, v: unknown) => {
  const f = field(form, name) as HTMLInputElement;
  if (f.type === 'checkbox') f.checked = Boolean(v);
  else f.value = v === null || v === undefined ? '' : String(v);
};
const getValue = (form: HTMLFormElement, name: string) => field(form, name).value;
const getChecked = (form: HTMLFormElement, name: string) => (field(form, name) as HTMLInputElement).checked;

export function settingsToForm(form: HTMLFormElement, s: Settings): void {
  setValue(form, 'destinations', s.destinations.join('\n'));
  setValue(form, 'origins', s.origins.join('\n'));
  setValue(form, 'maxDeadheadMiles', s.maxDeadheadMiles);
  setValue(form, 'rpmMin', s.rpmMin);
  setValue(form, 'rpmMax', s.rpmMax);
  setValue(form, 'rpmMinRange', s.rpmMin ?? 0);
  setValue(form, 'rpmMaxRange', s.rpmMax ?? 10);
  setValue(form, 'minTotalRate', s.minTotalRate);
  setValue(form, 'includeUnpriced', s.includeUnpriced);
  setValue(form, 'costPerMile', s.costPerMile);
  setValue(form, 'minNetProfit', s.minNetProfit);

  const known = new Set(EQUIPMENT_OPTIONS.map((o) => o.toLowerCase()));
  form.querySelectorAll<HTMLInputElement>('input[name="equipment"]').forEach((cb) => {
    cb.checked = s.equipment.some((e) => e.toLowerCase() === cb.value.toLowerCase());
  });
  setValue(form, 'equipmentOther', s.equipment.filter((e) => !known.has(e.toLowerCase())).join(', '));

  setValue(form, 'maxWeight', s.maxWeight);
  setValue(form, 'maxLength', s.maxLength);
  setValue(form, 'size', s.size);
  setValue(form, 'pickupFrom', s.pickupFrom);
  setValue(form, 'pickupTo', s.pickupTo);

  setValue(form, 'minCreditScore', s.minCreditScore);
  setValue(form, 'maxDaysToPay', s.maxDaysToPay);
  setValue(form, 'blockedBrokers', s.blockedBrokers.join('\n'));

  setValue(form, 'mode', s.mode);
  setValue(form, 'scanIntervalMinutes', s.scanIntervalMinutes);
  setValue(form, 'activeEnabled', s.activeHours !== null);
  setValue(form, 'activeStart', s.activeHours?.start ?? '');
  setValue(form, 'activeEnd', s.activeHours?.end ?? '');
  setValue(form, 'quietEnabled', s.quietHours !== null);
  setValue(form, 'quietStart', s.quietHours?.start ?? '');
  setValue(form, 'quietEnd', s.quietHours?.end ?? '');
  setValue(form, 'dailySendCap', s.dailySendCap);
  setValue(form, 'brokerCooldownMinutes', s.brokerCooldownMinutes);

  setValue(form, 'templateSubject', s.template.subject);
  setValue(form, 'templateBody', s.template.body);
  setValue(form, 'profileName', s.profile.name);
  setValue(form, 'profileCompany', s.profile.company);
  setValue(form, 'profileMc', s.profile.mc);
  setValue(form, 'profilePhone', s.profile.phone);

  setValue(form, 'ntfyTopic', s.alerts.ntfyTopic);
  setValue(form, 'desktop', s.alerts.desktop);
}

export function formToSettings(form: HTMLFormElement, base: Settings): Settings {
  const checkedEquipment = [...form.querySelectorAll<HTMLInputElement>('input[name="equipment"]')]
    .filter((cb) => cb.checked)
    .map((cb) => cb.value);
  const win = (on: string, start: string, end: string) =>
    getChecked(form, on) ? { start: getValue(form, start), end: getValue(form, end) } : null;

  return {
    ...base,
    destinations: parseLocationList(getValue(form, 'destinations')),
    origins: parseLocationList(getValue(form, 'origins')),
    maxDeadheadMiles: numOrNull(getValue(form, 'maxDeadheadMiles')),
    rpmMin: numOrNull(getValue(form, 'rpmMin')),
    rpmMax: numOrNull(getValue(form, 'rpmMax')),
    minTotalRate: numOrNull(getValue(form, 'minTotalRate')),
    includeUnpriced: getChecked(form, 'includeUnpriced'),
    costPerMile: numOrNull(getValue(form, 'costPerMile')),
    minNetProfit: numOrNull(getValue(form, 'minNetProfit')),
    equipment: [...checkedEquipment, ...listFromText(getValue(form, 'equipmentOther'))],
    maxWeight: numOrNull(getValue(form, 'maxWeight')),
    maxLength: numOrNull(getValue(form, 'maxLength')),
    size: getValue(form, 'size') as Settings['size'],
    pickupFrom: getValue(form, 'pickupFrom') || null,
    pickupTo: getValue(form, 'pickupTo') || null,
    minCreditScore: numOrNull(getValue(form, 'minCreditScore')),
    maxDaysToPay: numOrNull(getValue(form, 'maxDaysToPay')),
    blockedBrokers: linesFromText(getValue(form, 'blockedBrokers')),
    mode: getValue(form, 'mode') as Settings['mode'],
    scanIntervalMinutes: numOrNull(getValue(form, 'scanIntervalMinutes')) as number,
    activeHours: win('activeEnabled', 'activeStart', 'activeEnd'),
    quietHours: win('quietEnabled', 'quietStart', 'quietEnd'),
    dailySendCap: numOrNull(getValue(form, 'dailySendCap')) as number,
    brokerCooldownMinutes: numOrNull(getValue(form, 'brokerCooldownMinutes')) as number,
    template: { subject: getValue(form, 'templateSubject'), body: getValue(form, 'templateBody') },
    profile: {
      name: getValue(form, 'profileName'),
      company: getValue(form, 'profileCompany'),
      mc: getValue(form, 'profileMc'),
      phone: getValue(form, 'profilePhone'),
    },
    alerts: { ntfyTopic: getValue(form, 'ntfyTopic').trim(), desktop: getChecked(form, 'desktop') },
  };
}

/** Keep each RPM slider and its number box in sync. */
export function bindRpmSync(form: HTMLFormElement): void {
  for (const [num, range, emptyAt] of [['rpmMin', 'rpmMinRange', '0'], ['rpmMax', 'rpmMaxRange', '10']] as const) {
    const n = field(form, num);
    const r = field(form, range);
    r.addEventListener('input', () => { n.value = String(Number(r.value)); });
    n.addEventListener('input', () => { r.value = n.value === '' ? emptyAt : n.value; });
  }
}

const SAMPLE_LOAD = {
  datLoadId: 'ABC123', origin: 'Atlanta, GA', destination: 'Dallas, TX', miles: 800, rate: 2400, equipment: 'Van',
  weight: 40000, length: 53, size: 'full' as const, pickupDate: '2026-10-14', deadheadMiles: 20,
  brokerName: 'Acme Logistics', brokerEmail: 'ops@acme.example', brokerPhone: null, brokerMc: '123456',
  creditScore: 90, daysToPay: 30, raw: null,
};

/** Render the email template from the form's current values against a sample load. */
export function previewFor(form: HTMLFormElement, base: Settings): { subject: string; body: string } {
  return renderEmail(SAMPLE_LOAD, formToSettings(form, base));
}

/**
 * Everything DAT-specific lives here. If DAT changes its data, edit these lists; nothing else needs to change.
 * Names come from fields observed in DAT One's data (see spec §12). "Calibrate" in the popup shows which were recognized.
 */
export const DAT_GRAPHQL = {
  urlIncludes: '/graphql',
  loadsMarker: '"findLoads"',
  detailsMarker: '"getLoadDetails"',
};

interface LocationPaths { text: string[]; city: string[]; state: string[] }

const loc = (prefix: string): LocationPaths => ({
  text: [`${prefix}Text`],
  city: [`${prefix}.city`, `${prefix}City`, `${prefix}.location.city`],
  state: [`${prefix}.stateProv`, `${prefix}.stateOrProvince`, `${prefix}.state`, `${prefix}State`, `${prefix}.location.stateProv`],
});

export const FIELD_PATHS = {
  id: ['resultId', 'id', 'loadId', 'postingId'],
  origin: loc('origin'),
  destination: loc('destination'),
  miles: ['trip', 'tripMiles', 'tripLength.miles', 'tripLength', 'miles'],
  deadhead: ['deadhead', 'deadheadMiles', 'originDeadhead.miles'],
  rate: ['rateInfo.rate.rateUsd', 'rateInfo.rateUsd', 'rateInfo.nonBookable.rateUsd', 'rateInfo.bookable.rateUsd', 'rate.rateUsd', 'rate'],
  equipment: ['assetInfo.equipmentType', 'equipmentType', 'equipment'],
  weight: ['capacity.maximumWeightPounds', 'weightPounds', 'weight'],
  length: ['capacity.maximumLengthFeet', 'lengthFeet', 'length'],
  size: ['capacity.fullPartial', 'fullPartial', 'loadSize'],
  pickup: ['availability.earliestWhen', 'availableFrom', 'pickupDate'],
  company: ['posterInfo.companyName', 'company', 'companyName'],
  mc: ['posterDotIds.brokerMcNumber', 'brokerMc', 'mcNumber'],
  creditScore: ['posterInfo.credit.creditScore', 'posterInfo.credit.score', 'creditScore'],
  daysToPay: ['posterInfo.credit.daysToPay', 'daysToPay'],
  email: ['contact.email', 'posterInfo.contact.email', 'dispatcher.email', 'email'],
  phone: ['contact.phone', 'posterInfo.contact.phone', 'dispatcher.phone', 'phone'],
};

/** Fallback for reading the visible results table when no network data has been captured. Calibrate before relying on it. */
export interface DomSelectors {
  row: string;
  idAttr: string;
  origin: string;
  destination: string;
  miles: string;
  rate: string;
  equipment: string;
  pickup: string;
  company: string;
  mailto: string;
  tel: string;
}

export const DOM_SELECTORS: DomSelectors = {
  row: '[data-load-id]',
  idAttr: 'data-load-id',
  origin: '[data-field="origin"]',
  destination: '[data-field="destination"]',
  miles: '[data-field="miles"]',
  rate: '[data-field="rate"]',
  equipment: '[data-field="equipment"]',
  pickup: '[data-field="pickup"]',
  company: '[data-field="company"]',
  mailto: 'a[href^="mailto:"]',
  tel: 'a[href^="tel:"]',
};

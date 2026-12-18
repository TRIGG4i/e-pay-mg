import test from 'node:test';
import assert from 'node:assert/strict';

await import('../web/assets/pricing.js');
await import('../web/assets/settings-core.js');
const S = globalThis.EpaySettingsCore;
const D = globalThis.EpayPricing.DEFAULTS;

const OFFICE = { name: 'HELPEO', slogan: 'Besoin d’aide ? On est là', legal: 'HELPEO, un service de PREST OFFICE SARL' };
const DOCS = { prefixes: { quote: 'DV', operation: 'OP', receipt: 'RC' }, quoteValidityDays: 0, quoteNote: 'Montant tout compris.', receiptNote: 'Opération validée.' };

test('réglages d’origine : frais bancaires 3 % + 0,99 €, sans mode SEPA', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  assert.equal(defaults.pricing.fundingCardPercent, 3);
  assert.equal(defaults.pricing.fundingCardFixedEUR, 0.99);
  assert.equal(defaults.pricing.fundingMode, undefined);
  assert.equal(defaults.pricing.fundingSepaFixedEUR, undefined);
  assert.equal(defaults.pricing.bankCurrencyFeePercent, undefined);
  assert.equal(defaults.receive.receiveVisaFeePercent, 3.75);
});

test('migration : ancien 4,45 % et réception 4 % → 3 % + 0,99 € et 3,75 %', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = {
    pricing: { bankCurrencyFeePercent: 4.45, cardFeePercent: 3, t1: 4.99 },
    receive: { receiveVisaFeePercent: 4, receiveRoundTo: 100 },
    company: { name: 'E-Pay MG', slogan: 'Paiements en devise' }
  };
  const next = S.merged(stored, defaults);
  assert.equal(next.pricing.fundingCardPercent, 3);
  assert.equal(next.pricing.fundingCardFixedEUR, 0.99);
  assert.equal(next.pricing.fundingMode, undefined);
  assert.equal(next.pricing.fundingSepaFixedEUR, undefined);
  assert.equal(next.pricing.bankCurrencyFeePercent, undefined);
  assert.equal(next.pricing.cardFeePercent, 3);
  assert.equal(next.receive.receiveVisaFeePercent, 3.75);
  assert.equal(next.company.name, 'HELPEO');
  assert.equal(S.needsRewrite(stored, next, defaults), true);
});

test('migration : helpeo12 à 2 % + 0,99 € ou SEPA → 3 % + 0,99 € en mémoire seulement', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = {
    updatedAt: '2026-12-18T12:00:00.000Z',
    pricing: { fundingMode: 'card', fundingCardPercent: 2, fundingCardFixedEUR: 0.99, fundingSepaFixedEUR: 0.85 }
  };
  const next = S.merged(stored, defaults);
  assert.equal(next.pricing.fundingCardPercent, 3);
  assert.equal(next.pricing.fundingCardFixedEUR, 0.99);
  assert.equal(next.pricing.fundingMode, undefined);
  assert.equal(next.pricing.fundingSepaFixedEUR, undefined);
  assert.equal(stored.updatedAt, '2026-12-18T12:00:00.000Z');
  assert.equal(stored.pricing.fundingCardPercent, 2);
  assert.equal(stored.pricing.fundingMode, 'card');
  assert.equal(S.needsRewrite(stored, next, defaults), false);
});

test('migration : un 2 % enregistré après helpeo13 reste 2 % au rechargement', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = S.makeDefaults(D, OFFICE, DOCS);
  stored.updatedAt = '2026-12-19T08:00:00.000Z';
  stored.pricing.fundingCardPercent = 2;
  const next = S.merged(stored, defaults);
  assert.equal(next.pricing.fundingCardPercent, 2);
  assert.equal(next.pricing.fundingCardFixedEUR, 0.99);
  assert.equal(S.needsRewrite(stored, next, defaults), false);
});

test('migration : un pourcentage de frais bancaires déjà personnalisé est conservé', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = { pricing: { fundingMode: 'card', fundingCardPercent: 2.1, fundingCardFixedEUR: 1.1, fundingSepaFixedEUR: 0.9 } };
  const next = S.merged(stored, defaults);
  assert.equal(next.pricing.fundingCardPercent, 2.1);
  assert.equal(next.pricing.fundingCardFixedEUR, 1.1);
  assert.equal(next.pricing.fundingMode, undefined);
  assert.equal(next.pricing.fundingSepaFixedEUR, undefined);
  assert.equal(S.needsRewrite(stored, next, defaults), false);
});

test('migration : une réception déjà à 3,75 % n’est pas réécrite pour ce champ', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = { receive: { receiveVisaFeePercent: 3.75 }, pricing: { fundingCardPercent: 3, fundingCardFixedEUR: 0.99 } };
  const next = S.merged(stored, defaults);
  assert.equal(next.receive.receiveVisaFeePercent, 3.75);
});

test('migration : l’horodatage déjà synchronisé est conservé', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = { updatedAt: '2026-12-10T08:00:00.000Z', pricing: { bankCurrencyFeePercent: 4.45 }, company: { name: 'HELPEO' } };
  const next = S.merged(stored, defaults);
  const written = S.migratedRecord(stored, next);
  assert.equal(written.updatedAt, '2026-12-10T08:00:00.000Z');
  assert.equal(written.pricing.fundingCardPercent, 3);
  assert.equal(written.pricing.bankCurrencyFeePercent, undefined);
});

test('migration : des réglages distants plus récents gardent leurs champs métier', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const remote = {
    updatedAt: '2026-12-18T18:00:00.000Z',
    company: { name: 'HELPEO Bureau' },
    pricing: { fundingMode: 'sepa', fundingCardPercent: 2, fundingCardFixedEUR: 0.99, fundingSepaFixedEUR: 0.85, t1: 4.99 }
  };
  const next = S.merged(remote, defaults);
  assert.equal(next.company.name, 'HELPEO Bureau');
  assert.equal(next.pricing.fundingCardPercent, 3);
  assert.equal(next.pricing.fundingMode, undefined);
  assert.equal(remote.updatedAt, '2026-12-18T18:00:00.000Z');
  assert.equal(S.needsRewrite(remote, next, defaults), false);
});

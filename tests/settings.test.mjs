import test from 'node:test';
import assert from 'node:assert/strict';

await import('../web/assets/pricing.js');
await import('../web/assets/settings-core.js');
const S = globalThis.EpaySettingsCore;
const D = globalThis.EpayPricing.DEFAULTS;

const OFFICE = { name: 'HELPEO', slogan: 'Besoin d’aide ? On est là', legal: 'HELPEO, un service de PREST OFFICE SARL' };
const DOCS = { prefixes: { quote: 'DV', operation: 'OP', receipt: 'RC' }, quoteValidityDays: 0, quoteNote: 'Montant tout compris.', receiptNote: 'Opération validée.' };

test('réglages d’origine : TransferGo carte, plus de frais Wise 4,45 %', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  assert.equal(defaults.pricing.fundingMode, 'card');
  assert.equal(defaults.pricing.fundingCardPercent, 2);
  assert.equal(defaults.pricing.fundingCardFixedEUR, 0.99);
  assert.equal(defaults.pricing.fundingSepaFixedEUR, 0.85);
  assert.equal(defaults.pricing.bankCurrencyFeePercent, undefined);
  assert.equal(defaults.receive.receiveVisaFeePercent, 3.75);
});

test('migration : ancien 4,45 % Wise et réception 4 % → valeurs actuelles', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = {
    pricing: { bankCurrencyFeePercent: 4.45, cardFeePercent: 3, t1: 4.99 },
    receive: { receiveVisaFeePercent: 4, receiveRoundTo: 100 },
    company: { name: 'E-Pay MG', slogan: 'Paiements en devise' }
  };
  const next = S.merged(stored, defaults);
  assert.equal(next.pricing.fundingMode, 'card');
  assert.equal(next.pricing.fundingCardPercent, 2);
  assert.equal(next.pricing.fundingCardFixedEUR, 0.99);
  assert.equal(next.pricing.fundingSepaFixedEUR, 0.85);
  assert.equal(next.pricing.bankCurrencyFeePercent, undefined);
  assert.equal(next.pricing.cardFeePercent, 3);
  assert.equal(next.receive.receiveVisaFeePercent, 3.75);
  assert.equal(next.company.name, 'HELPEO');
  assert.equal(S.needsRewrite(stored, next), true);
});

test('migration : un mode TransferGo déjà choisi est conservé', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = { pricing: { fundingMode: 'sepa', fundingCardPercent: 2.1, fundingSepaFixedEUR: 0.9 } };
  const next = S.merged(stored, defaults);
  assert.equal(next.pricing.fundingMode, 'sepa');
  assert.equal(next.pricing.fundingCardPercent, 2.1);
  assert.equal(next.pricing.fundingSepaFixedEUR, 0.9);
  assert.equal(next.pricing.fundingCardFixedEUR, 0.99);
});

test('migration : une réception déjà à 3,75 % n’est pas réécrite pour ce champ', () => {
  const defaults = S.makeDefaults(D, OFFICE, DOCS);
  const stored = { receive: { receiveVisaFeePercent: 3.75 }, pricing: { fundingMode: 'card', fundingCardPercent: 2, fundingCardFixedEUR: 0.99, fundingSepaFixedEUR: 0.85 } };
  const next = S.merged(stored, defaults);
  assert.equal(next.receive.receiveVisaFeePercent, 3.75);
});

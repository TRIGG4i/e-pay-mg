import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

await import('../web/assets/pricing.js');
await import('../web/assets/quote-funding.js');
const F = globalThis.EpayQuoteFunding;

function memoryStorage(seed = {}) {
  const data = { ...seed };
  return {
    getItem: key => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    data
  };
}

test('Modifier le calcul : un ancien devis sans fundingMode ne remplace pas le virement SEPA enregistré', () => {
  const storage = memoryStorage({ epayFundingMode: 'sepa' });
  const state = { fundingMode: 'sepa', pendingQuoteId: null, fundingEditBackup: undefined };
  const legacyQuote = { id: 'q-legacy', amount: 200, currency: 'EUR' };

  F.beginQuoteEdit(state, legacyQuote, storage);
  assert.equal(state.fundingMode, 'card');
  assert.equal(storage.getItem('epayFundingMode'), 'sepa');

  F.cancelQuoteEdit(state, storage);
  assert.equal(state.fundingMode, 'sepa');
  assert.equal(storage.getItem('epayFundingMode'), 'sepa');
  assert.equal(state.pendingQuoteId, null);
});

test('fin de modification : le calculateur reprend le mode enregistré, le devis garde le sien', () => {
  const storage = memoryStorage({ epayFundingMode: 'sepa' });
  const state = { fundingMode: 'sepa', pendingQuoteId: 'q1', fundingEditBackup: undefined };
  F.beginQuoteEdit(state, { id: 'q1', fundingMode: 'card' }, storage);
  state.fundingMode = 'card';
  F.finishQuoteEdit(state, storage);
  assert.equal(state.fundingMode, 'sepa');
  assert.equal(storage.getItem('epayFundingMode'), 'sepa');
});

test('pendant la modification, un clic sur le mode ne réécrit pas la préférence du calculateur', () => {
  const storage = memoryStorage({ epayFundingMode: 'sepa' });
  const state = { fundingMode: 'card', pendingQuoteId: 'q1', fundingEditBackup: 'sepa' };
  F.chooseFundingMode(state, 'card', storage);
  assert.equal(state.fundingMode, 'card');
  assert.equal(storage.getItem('epayFundingMode'), 'sepa');
  F.cancelQuoteEdit(state, storage);
  assert.equal(state.fundingMode, 'sepa');
});

test('hors modification, le choix du calculateur reste enregistré', () => {
  const storage = memoryStorage({ epayFundingMode: 'sepa' });
  const state = { fundingMode: 'sepa', pendingQuoteId: null };
  F.chooseFundingMode(state, 'card', storage);
  assert.equal(state.fundingMode, 'card');
  assert.equal(storage.getItem('epayFundingMode'), 'card');
});

test('app-core : Modifier le calcul n’écrit plus epayFundingMode, et l’annulation restaure le mode', () => {
  const core = readFileSync(new URL('../web/assets/app-core.js', import.meta.url), 'utf8');
  const edit = core.slice(core.indexOf('function editQuoteCalc()'), core.indexOf('function applyPendingQuote()'));
  assert.match(edit, /EpayQuoteFunding\.beginQuoteEdit/);
  assert.doesNotMatch(edit, /localStorage\.setItem\('epayFundingMode'/);
  assert.match(core, /EpayQuoteFunding\.cancelQuoteEdit/);
  assert.match(core, /EpayQuoteFunding\.finishQuoteEdit/);
  assert.match(core, /force \? 75000 : 25000/);
});

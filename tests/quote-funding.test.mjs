import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

await import('../web/assets/pricing.js');
const P = globalThis.EpayPricing;
const D = P.DEFAULTS;

test('anciens devis et opérations : fundingMode SEPA ou absent, chargement sans erreur', () => {
  const rate = 5053.77;
  for (const legacy of [{}, { fundingMode: 'sepa' }, { fundingMode: 'card' }, { fundingMode: 'wise' }]) {
    const quote = { id: 'q1', amount: 200, currency: 'EUR', transferType: 'bank', ...legacy };
    const operation = { id: 'o1', amount: 200, currency: 'EUR', transferType: 'bank', ...legacy };
    const fromQuote = P.client(quote.amount, rate, quote.transferType, { ...D, fundingMode: quote.fundingMode });
    const fromOp = P.client(operation.amount, rate, operation.transferType, { ...D, fundingMode: operation.fundingMode });
    assert.ok(fromQuote && fromQuote.total > 0);
    assert.equal(fromQuote.total, fromOp.total);
    const funded = 200 + 200 * 0.0499;
    assert.ok(Math.abs(fromQuote.bankCurrencyFee - (funded * 0.03 + 0.99)) < 1e-9);
  }
});

test('app-core : plus de sélecteur de mode ni de préférence epayFundingMode', () => {
  const core = readFileSync(new URL('../web/assets/app-core.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(core, /epayFundingMode/);
  assert.doesNotMatch(core, /data-funding-mode/);
  assert.doesNotMatch(core, /EpayQuoteFunding/);
  assert.doesNotMatch(html, /data-funding-mode/);
  assert.doesNotMatch(html, /Virement SEPA/);
  assert.match(html, /Frais bancaires/);
});

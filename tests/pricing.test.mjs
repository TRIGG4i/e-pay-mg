import test from 'node:test';
import assert from 'node:assert/strict';

await import('../web/assets/pricing.js');
const P = globalThis.EpayPricing;
const D = P.DEFAULTS;

test('frais bancaires : 3 % + 0,99 € sur le montant + commission, en euro', () => {
  assert.equal(D.fundingCardPercent, 3);
  assert.equal(D.fundingCardFixedEUR, 0.99);
  assert.equal(D.fundingMode, undefined);
  assert.equal(D.fundingSepaFixedEUR, undefined);
  assert.equal(D.bankCurrencyFeePercent, undefined);
  const funded = 1000 + 29.9; // 1 000 EUR, commission 2,99 %
  assert.equal(P.fundingFee(funded, D, 'EUR'), funded * 0.03 + 0.99);
  const t = P.client(1000, 5053.77, 'bank', D);
  assert.equal(t.percent, 2.99);
  assert.ok(Math.abs(t.bankCurrencyFee - (funded * 0.03 + 0.99)) < 1e-9);
  assert.ok(Math.abs(t.foreignSubtotal - (funded + t.bankCurrencyFee)) < 1e-9);
});

test('frais bancaires : un ancien mode SEPA est ignoré, le calcul reste 3 % + 0,99 €', () => {
  const funded = 1000 + 29.9;
  const legacy = { ...D, fundingMode: 'sepa', fundingSepaFixedEUR: 0.85 };
  assert.equal(P.fundingFee(funded, legacy, 'EUR'), funded * 0.03 + 0.99);
  const t = P.client(1000, 5053.77, 'bank', legacy);
  assert.ok(Math.abs(t.bankCurrencyFee - (funded * 0.03 + 0.99)) < 1e-9);
});

test('frais bancaires : frais fixe en euro converti en dollar au taux VISA de base', () => {
  const rates = { EUR: 5000, USD: 4000 }; // 1 EUR = 1,25 USD
  const usd = { ...D, currency: 'USD', baseEUR: rates.EUR, baseUSD: rates.USD };
  assert.equal(P.eurInCurrency(0.99, usd), 0.99 * 1.25);
  const funded = 1000 + 29.9;
  assert.equal(P.fundingFee(funded, usd, 'USD'), funded * 0.03 + 0.99 * 1.25);
  const t = P.client(1000, 5053.77, 'bank', usd);
  assert.ok(Math.abs(t.bankCurrencyFee - (funded * 0.03 + 0.99 * 1.25)) < 1e-9);
  assert.equal(P.eurInCurrency(0.99, { ...D, currency: 'EUR', baseEUR: rates.EUR, baseUSD: rates.USD }), 0.99);
});

test('espèces / Mobile : frais de retrait mobile money, grille MVola palier par palier', () => {
  const W = a => P.withdrawalFee(a, D);
  const grid = [[100, 1000, 100], [1001, 5000, 150], [5001, 10000, 275], [10001, 20000, 550], [20001, 25000, 650],
    [25001, 50000, 1300], [50001, 100000, 1900], [100001, 250000, 3400], [250001, 500000, 4700], [500001, 1000000, 8800],
    [1000001, 2000000, 14700], [2000001, 3000000, 19600], [3000001, 4000000, 24500], [4000001, 5000000, 29400]];
  for (const [from, to, fee] of grid) { assert.equal(W(from), fee, `${from} MGA`); assert.equal(W(to), fee, `${to} MGA`); }
  assert.equal(D.cashWithdrawalMaxMGA, 5000000);
  assert.equal(D.cashFreeFromMGA, 10000000);
  assert.equal(W(0), 0);
});

test('espèces / Mobile : retraits plafonnés à 5 000 000, sans frais de retrait dès 10 000 000', () => {
  const W = a => P.withdrawalFee(a, D);
  assert.equal(W(7000000), 44100); // 5 000 000 + 2 000 000 : 29 400 + 14 700
  assert.equal(W(5001000), 29500); // 5 000 000 + 1 000 : 29 400 + 100
  assert.equal(W(9940000), 58800); // 5 000 000 + 4 940 000 : 29 400 + 29 400 (sous le plafond de lissage)
  assert.equal(W(10000000), 0);
  assert.equal(W(25000000), 0);
  const rate = 5211.95, big = P.client(2000, rate, 'cash', D);
  assert.ok(big.bankTotal >= 10000000);
  assert.equal(big.cashFee, 0);
  assert.equal(big.total, big.bankTotal);
  assert.equal(big.total, P.client(2000, rate, 'bank', D).total);
  const under = P.client(P.maxFromBudget(9999999, rate, 'bank', D), rate, 'cash', D);
  assert.ok(under.bankTotal < 10000000 && under.bankTotal > 9990000);
  assert.equal(under.cashFee, 10000000 - under.bankTotal);
  assert.equal(under.total, 10000000);
  for (const budget of [4460000, 9999000, 10000000, 10030000, 10058000, 12000000]) {
    const a = P.maxFromBudget(budget, rate, 'cash', D);
    assert.ok(P.client(a, rate, 'cash', D).total <= budget, `budget ${budget}`);
    assert.ok(P.client(a + 1, rate, 'cash', D).total > budget, `budget ${budget}, maximum`);
  }
});

test('espèces / Mobile : frais de retrait lissés sous 10 000 000, total espèces jamais au-dessus du seuil', () => {
  const W = a => P.withdrawalFee(a, D);
  assert.equal(W(9950000), 50000);
  assert.equal(W(9999000), 1000);
  assert.equal(W(10000000), 0);
  const cash = b => Math.min(Math.ceil((b + W(b)) / 1000) * 1000, b < 10000000 ? 10000000 : Infinity);
  assert.deepEqual([cash(9950000), cash(9999000), cash(10000000)], [10000000, 10000000, 10000000]);
  const rate = 5211.95;
  for (let a = 1755; a <= 1790; a += 0.05) {
    const t = P.client(a, rate, 'cash', D);
    if (t.bankTotal < 10000000) assert.ok(t.total <= 10000000, `${a} EUR : ${t.total}`);
    else assert.equal(t.total, t.bankTotal, `${a} EUR`);
  }
});

test('espèces / Mobile : monotonie, le total espèces ne baisse jamais quand le total banque monte', () => {
  const W = a => P.withdrawalFee(a, D);
  const cash = b => Math.min(Math.ceil((b + W(b)) / 1000) * 1000, b < 10000000 ? 10000000 : Infinity);
  const sweeps = [[9800000, 10200000, 1000], [1000, 12000000, 1000]];
  for (const [from, to, step] of sweeps) {
    let prev = -Infinity;
    for (let b = from; b <= to; b += step) { const c = cash(b); assert.ok(c >= prev, `total banque ${b} : ${c} < ${prev}`); assert.ok(c >= b, `${b}`); prev = c; }
  }
  const rate = 5211.95;
  let last = null;
  for (let a = 1755; a <= 1790; a += 0.01) {
    const t = P.client(Math.round(a * 100) / 100, rate, 'cash', D);
    if (last && t.bankTotal > last.bankTotal) assert.ok(t.total >= last.total, `${a} EUR : ${t.total} < ${last.total}`);
    last = t;
  }
});

test('commission par tranche', () => {
  assert.equal(P.commissionPercent(350, D), 4.99);
  assert.equal(P.commissionPercent(351, D), 3.99);
  assert.equal(P.commissionPercent(500, D), 3.99);
  assert.equal(P.commissionPercent(501, D), 2.99);
});

test('taux VISA de base → taux client (+4 %) et total arrondi au millier supérieur', () => {
  const rate = P.clientRate(5150.21, D);
  assert.equal(Math.round(rate * 100) / 100, 5356.22);
  const t = P.client(1000, rate, 'bank', D);
  assert.equal(t.total % 1000, 0);
  assert.equal(Math.round(t.convertedMGA), 5356218);
  assert.equal(Math.round(t.serviceFeesMGA), t.total - Math.round(t.convertedMGA));
  assert.ok(t.total > t.convertedMGA);
});

test('coût interne : carte étrangère (recharge 1 %) et débit direct', () => {
  const rate = P.ownerRate(5150.21, D);
  const foreign = P.owner(1000, rate, 'foreign', D), direct = P.owner(1000, rate, 'direct', D);
  assert.ok(foreign.debitMGA > direct.debitMGA);
  assert.equal(direct.debits, 2);
  assert.equal(Math.round(direct.debitMGA), Math.round(1000 * rate + 2 * D.ownerFixedFeeMGA));
  const profit = P.client(1000, P.clientRate(5150.21, D), 'bank', D).total - foreign.debitMGA;
  assert.ok(profit > 350000 && profit < 500000, `bénéfice ${profit}`);
});

test('plafond de carte : 5 000 000 MGA par débit, frais fixe de 1 000 compris', () => {
  const one = P.owner(4999000, 1, 'direct', D);
  assert.deepEqual([one.debits, one.fixedFeeMGA, one.debitMGA], [1, 1000, 5000000]);
  const two = P.owner(4999001, 1, 'direct', D);
  assert.deepEqual([two.debits, two.fixedFeeMGA, two.lastDebitMGA, two.debitMGA], [2, 2000, 1001, 5001001]);
  const big = P.owner(16000000, 1, 'direct', D);
  assert.deepEqual([big.debits, big.fixedFeeMGA, big.debitMGA], [4, 4000, 16004000]);
  assert.equal(big.perDebitMGA * 3 + big.lastDebitMGA - big.feePerDebitMGA, 16000000);
  const free = P.owner(16000000, 1, 'direct', { ...D, ownerCardLimitMGA: 0 });
  assert.deepEqual([free.debits, free.debitMGA], [1, 16001000]);
  const eur = P.owner(1000, P.ownerRate(5150.21, D), 'foreign', D);
  assert.deepEqual([eur.debits, Math.round(eur.lastDebitMGA), Math.round(eur.debitMGA)], [2, 386310, 5386310]);
});

test('tarifs personnalisés pris en compte', () => {
  const cfg = { ...D, tiers: [{ below: 100, percent: 10 }, { below: 200, percent: 5 }, { below: null, percent: 1 }], roundTo: 500 };
  assert.equal(P.commissionPercent(150, cfg), 5);
  assert.equal(P.client(1000, 5000, 'bank', cfg).total % 500, 0);
});

test('réception : taux VISA inverse moins les frais bancaires (3,75 %), commission du palier à part', () => {
  assert.equal(D.receiveVisaFeePercent, 3.75);
  assert.equal(Math.round(P.receiveVisaRate(5127.3, D) * 100) / 100, 4941.98);
  const base = 1 / 0.0001950345, at4 = { ...D, receiveVisaFeePercent: 4 };
  assert.equal(Math.round(P.receiveVisaRate(base, at4) * 100) / 100, 4930.09);
  const old = P.receive(1000, base, at4);
  assert.equal(old.percent, 2.99);
  assert.equal(Math.round(old.rate * 100) / 100, 4782.68);
  assert.equal(old.payout, 4782600);
  assert.equal(Math.round(old.marginMGA), Math.round(1000 * old.visaRate) - 4782600);
  const r = P.receive(1000, base, D);
  assert.equal(Math.round(r.visaRate * 100) / 100, 4941.97);
  assert.equal(r.payout, 4794200);
  assert.equal(P.receive(350, base, D).percent, 4.99);
  assert.equal(P.receive(0, base, D), null);
});

test('réception : montant en devise à recevoir pour remettre un montant en ariary', () => {
  const base = 5127.3;
  for (const target of [500000, 1639400, 10000000]) {
    const need = P.receiveForPayout(target, base, D);
    assert.ok(P.receive(need, base, D).payout >= target, `${need} suffit pour ${target}`);
    assert.ok(P.receive(need - 0.01, base, D).payout < target, `${need} est le minimum pour ${target}`);
  }
});

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg} : ${a} ≠ ${b}`);

test('envoi : commission HELPEO + frais divers = frais de service (contrôle 766,32 EUR)', () => {
  const cash = P.client(766.32, 5211.95, 'cash', D);
  assert.equal(cash.percent, 2.99);
  assert.equal(cash.commissionMGA, 119421);
  near(cash.commissionMGA + cash.otherFeesMGA, cash.serviceFeesMGA, 'espèces');
  const bank = P.client(766.32, 5211.95, 'bank', D);
  assert.equal(bank.commissionMGA, 119421);
  near(bank.commissionMGA + bank.otherFeesMGA, bank.serviceFeesMGA, 'banque');
  assert.equal(Math.round(cash.otherFeesMGA - bank.otherFeesMGA), cash.total - bank.total);
  const legacy = P.client(766.32, 5211.95, 'bank', { ...D, fundingMode: 'sepa' });
  assert.equal(legacy.commissionMGA, 119421);
  assert.equal(legacy.total, bank.total);
});

test('envoi : séparation sur tous les paliers et les deux modes', () => {
  for (const rate of [4584.9, 5053.77, 5211.95, 5356.22]) {
    for (const amount of [1, 49.5, 200, 350, 350.99, 351, 500, 501, 766.32, 1000, 2500, 12000]) {
      for (const mode of ['bank', 'cash']) {
        const t = P.client(amount, rate, mode, D), tag = `${amount} ${mode} à ${rate}`;
        assert.equal(t.commissionMGA, Math.round(amount * t.percent / 100 * rate), tag);
        assert.ok(Number.isInteger(t.commissionMGA) && t.otherFeesMGA >= 0, tag);
        near(t.commissionMGA + t.otherFeesMGA, t.serviceFeesMGA, tag);
        near(t.convertedMGA + t.serviceFeesMGA, t.total, tag);
      }
    }
  }
  assert.equal(P.client(300, 5211.95, 'cash', D).percent, 4.99);
  assert.equal(P.client(300, 5211.95, 'cash', D).commissionMGA, 78023);
  assert.equal(P.client(400, 5211.95, 'bank', D).commissionMGA, 83183);
});

test('réception : commission HELPEO + frais divers = marge (contrôle 766,32 EUR, base 5 127,30)', () => {
  const r = P.receive(1000, 1 / 0.0001950345, D);
  assert.equal(r.payout, 4794200);
  assert.equal(r.commissionMGA, Math.round(r.grossMGA * 0.0299));
  assert.equal(r.commissionMGA, 147765);
  assert.equal(Math.round(r.otherFeesMGA), 9);
  near(r.commissionMGA + r.otherFeesMGA, r.marginMGA, '1 000 EUR');
  const ctrl = P.receive(766.32, 5127.3, D);
  assert.equal(Math.round(ctrl.visaRate * 100) / 100, 4941.98);
  assert.equal(Math.round(ctrl.grossMGA), 3787135);
  assert.equal(ctrl.percent, 2.99);
  assert.deepEqual([ctrl.payout, ctrl.commissionMGA, Math.round(ctrl.otherFeesMGA), Math.round(ctrl.marginMGA)], [3673800, 113235, 100, 113335]);
  const before = P.receive(766.32, 5127.3, { ...D, receiveVisaFeePercent: 4 });
  assert.deepEqual([before.payout, before.commissionMGA, Math.round(before.otherFeesMGA), Math.round(before.marginMGA)], [3665000, 112963, 68, 113031]);
  for (const base of [4584.9, 5127.3, 5300]) {
    for (const amount of [1, 120, 350, 351, 500, 501, 766.32, 1000, 9999.99]) {
      const x = P.receive(amount, base, D), tag = `${amount} à ${base}`;
      assert.equal(x.payout, Math.floor(amount * x.rate / 100 + 1e-9) * 100, tag);
      assert.ok(Number.isInteger(x.commissionMGA) && x.otherFeesMGA >= 0 && x.otherFeesMGA < D.receiveRoundTo + 1, tag);
      near(x.commissionMGA + x.otherFeesMGA, x.marginMGA, tag);
      near(x.payout + x.marginMGA, x.grossMGA, tag);
    }
  }
});

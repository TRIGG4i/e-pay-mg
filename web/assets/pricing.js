// Moteur de prix HELPEO : total client et coût interne d'une opération en devise, et réception
// (devise reçue de l'étranger, ariary remis au client). Sans DOM ni stockage : partagé par l'app
// et les tests. Les taux reçus sont des taux VISA de base (sans frais) ; chaque marge vient des
// tarifs (Réglages › Tarifs).
(function (root) {
  'use strict';
  const DEFAULTS = Object.freeze({
    // Commission selon le montant envoyé (en devise) : 4,99 % sous 351, 3,99 % sous 501, 2,99 % au-delà.
    tiers: [{ below: 351, percent: 4.99 }, { below: 501, percent: 3.99 }, { below: null, percent: 2.99 }],
    // Recharge TransferGo (mesuré le 15/12/2026, EUR → SEPA) : carte européenne par défaut.
    fundingMode: 'card',
    fundingCardPercent: 2,
    fundingCardFixedEUR: 0.99,
    fundingSepaFixedEUR: 0.85,
    cardFeePercent: 3,
    fixedVisaFeeMGA: 4500,
    // Espèces / Mobile Money : frais de retrait mobile money au Cash Point, grille MVola du 17/02/2025
    // (mvola.mg, Tarifs ; la même chez Orange Money et Airtel Money), montant retiré jusqu'à `upTo` → frais.
    // Le total banque se retire en retraits de `cashWithdrawalMaxMGA` au plus ; à partir de
    // `cashFreeFromMGA`, aucun frais de retrait : total espèces = total banque (0 = toujours des frais).
    cashWithdrawalTiers: Object.freeze([
      { upTo: 1000, feeMGA: 100 }, { upTo: 5000, feeMGA: 150 }, { upTo: 10000, feeMGA: 275 }, { upTo: 20000, feeMGA: 550 },
      { upTo: 25000, feeMGA: 650 }, { upTo: 50000, feeMGA: 1300 }, { upTo: 100000, feeMGA: 1900 }, { upTo: 250000, feeMGA: 3400 },
      { upTo: 500000, feeMGA: 4700 }, { upTo: 1000000, feeMGA: 8800 }, { upTo: 2000000, feeMGA: 14700 }, { upTo: 3000000, feeMGA: 19600 },
      { upTo: 4000000, feeMGA: 24500 }, { upTo: 5000000, feeMGA: 29400 }
    ].map(Object.freeze)),
    cashWithdrawalMaxMGA: 5000000,
    cashFreeFromMGA: 10000000,
    roundTo: 1000,
    clientVisaFeePercent: 4,
    ownerVisaFeePercent: 3.5,
    rechargeFeePercent: 1,
    ownerFixedFeeMGA: 1000,
    // Plafond d'un débit de la carte VISA malgache (par carte et par jour), frais fixe compris ; 0 = sans plafond.
    ownerCardLimitMGA: 5000000,
    // Réception : frais bancaires du calculateur VISA (carte en devise, dépense en MGA), arrondi du montant remis.
    // 3,75 % depuis le 10/12/2026 (décision de Tolotra ; 4 % avant).
    receiveVisaFeePercent: 3.75,
    receiveRoundTo: 100
  });
  const CURRENCIES = ['EUR', 'USD'];
  // Taux VISA de base observés le 24/10/2026 : seulement si aucun taux n'a jamais pu être chargé.
  const FALLBACK_BASE = Object.freeze({ EUR: 5150.21, USD: 4584.9 });
  // Sens inverse (1 EUR rapporte X MGA), observé le 25/10/2026.
  const FALLBACK_RECEIVE = Object.freeze({ EUR: 5127.3, USD: 4584.9 });

  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const roundUp = (value, unit) => (unit > 0 ? Math.ceil(value / unit) * unit : value);
  const roundDown = (value, unit) => (unit > 0 ? Math.floor(value / unit + 1e-9) * unit : value);
  const config = cfg => ({ ...DEFAULTS, ...(cfg || {}) });

  function commissionPercent(amount, cfg) {
    const tiers = config(cfg).tiers;
    const tier = tiers.find(t => t.below == null || amount < t.below) || tiers[tiers.length - 1];
    return num(tier?.percent);
  }

  // Frais de retrait mobile money pour `amountMGA` : retraits de cashWithdrawalMaxMGA au plus (7 000 000 =
  // 5 000 000 + 2 000 000 = 29 400 + 14 700), chacun au tarif de la grille ; 0 à partir de cashFreeFromMGA.
  // Juste sous ce seuil, les frais sont plafonnés à l'écart qui reste (9 950 000 : 50 000 au lieu de 58 800),
  // pour que le total espèces n'y dépasse jamais le seuil et ne baisse jamais quand le total banque monte.
  // Un retrait sous le premier palier paie le premier palier ; au-delà du dernier, le dernier.
  function withdrawalFee(amountMGA, cfg) {
    const c = config(cfg), tiers = Array.isArray(c.cashWithdrawalTiers) ? c.cashWithdrawalTiers : [];
    const free = num(c.cashFreeFromMGA), max = num(c.cashWithdrawalMaxMGA);
    if (!(amountMGA > 0) || !tiers.length || (free > 0 && amountMGA >= free)) return 0;
    const fee = a => num((tiers.find(t => a <= num(t.upTo)) || tiers[tiers.length - 1]).feeMGA);
    const full = max > 0 ? Math.ceil(amountMGA / max - 1e-9) - 1 : 0;
    const grid = full * fee(max) + fee(amountMGA - full * max);
    return free > 0 ? Math.min(grid, free - amountMGA) : grid;
  }

  // Taux appliqués : base VISA + marge bancaire du client, ou de la carte du propriétaire.
  function clientRate(base, cfg) { return base > 0 ? base * (1 + config(cfg).clientVisaFeePercent / 100) : NaN; }
  function ownerRate(base, cfg) { return base > 0 ? base * (1 + config(cfg).ownerVisaFeePercent / 100) : NaN; }

  const fundingModeOf = cfg => (config(cfg).fundingMode === 'sepa' ? 'sepa' : 'card');
  const normalizeFundingMode = mode => (mode === 'sepa' ? 'sepa' : 'card');
  // Frais TransferGo libellés en euro : inchangés en EUR, convertis en USD au taux VISA de base.
  function eurInCurrency(eur, cfg) {
    const c = config(cfg), amount = num(eur);
    if (c.currency !== 'USD') return amount;
    const eurRate = num(c.baseEUR) || FALLBACK_BASE.EUR, usdRate = num(c.baseUSD) || FALLBACK_BASE.USD;
    return usdRate > 0 ? amount * eurRate / usdRate : amount;
  }
  // Carte / Apple Pay / Google Pay : 2 % du montant rechargé (envoi + commission) + 0,99 €.
  // Virement SEPA : 0,85 € fixe par opération.
  function fundingFee(fundedAmount, cfg, currency) {
    const c = config(currency ? { ...cfg, currency } : cfg);
    if (fundingModeOf(c) === 'sepa') return eurInCurrency(c.fundingSepaFixedEUR, c);
    return num(fundedAmount) * num(c.fundingCardPercent) / 100 + eurInCurrency(c.fundingCardFixedEUR, c);
  }

  // Total à payer par le client (MGA) pour envoyer `amount` en devise au taux client `rate`.
  function client(amount, rate, mode, cfg) {
    const c = config(cfg);
    if (!(amount > 0) || !(rate > 0)) return null;
    const percent = commissionPercent(amount, c);
    const commission = amount * percent / 100;
    const fundingMode = fundingModeOf(c);
    const bankCurrencyFee = fundingFee(amount + commission, c);
    const foreignSubtotal = amount + commission + bankCurrencyFee;
    const mgaSubtotal = foreignSubtotal * rate;
    const visaFee = mgaSubtotal * c.cardFeePercent / 100 + c.fixedVisaFeeMGA;
    const bankTotal = roundUp(mgaSubtotal + visaFee, c.roundTo);
    const cashFee = withdrawalFee(bankTotal, c), free = num(c.cashFreeFromMGA);
    // Sous le seuil sans frais, le total espèces ne le dépasse pas, même avec un arrondi qui ne le divise pas.
    const cashTotal = free > 0 && bankTotal < free ? Math.min(roundUp(bankTotal + cashFee, c.roundTo), free) : roundUp(bankTotal + cashFee, c.roundTo);
    const total = mode === 'cash' ? cashTotal : bankTotal;
    const convertedMGA = amount * rate, serviceFeesMGA = Math.max(0, total - convertedMGA);
    // Frais de service séparés : la commission du palier convertie au taux client (à l'ariary près),
    // et les frais divers, le reste (recharge TransferGo, frais de carte, retrait mobile money, arrondis). Somme = frais de service.
    const commissionMGA = Math.min(Math.round(commission * rate), Math.floor(serviceFeesMGA));
    return {
      rate, percent, commission, fundingMode, bankCurrencyFee, foreignSubtotal, mgaSubtotal, visaFee, bankTotal, cashFee, cashTotal, total,
      convertedMGA, serviceFeesMGA, commissionMGA, otherFeesMGA: serviceFeesMGA - commissionMGA,
      includedFeesCurrency: Math.max(0, (total - convertedMGA) / rate)
    };
  }

  // Coût réel pour le propriétaire : débit direct, ou carte étrangère rechargée (frais de recharge).
  // La carte malgache est débitée par tranches : chaque débit, frais fixe compris, reste sous le plafond
  // (5 000 000 MGA : 4 999 000 achetés + 1 000 de frais). Plusieurs débits = plusieurs cartes ou plusieurs jours.
  function owner(amount, rate, debitMode, cfg) {
    const c = config(cfg);
    if (!(amount > 0) || !(rate > 0)) return null;
    const foreign = debitMode === 'foreign';
    const totalToBuy = foreign ? amount / (1 - c.rechargeFeePercent / 100) : amount;
    const rechargeFee = foreign ? totalToBuy * c.rechargeFeePercent / 100 : 0;
    const buyMGA = totalToBuy * rate;
    const fee = num(c.ownerFixedFeeMGA), limit = num(c.ownerCardLimitMGA);
    const perDebitMGA = limit > fee ? limit - fee : Infinity;
    const debits = Number.isFinite(perDebitMGA) ? Math.max(1, Math.ceil(buyMGA / perDebitMGA - 1e-9)) : 1;
    const fixedFeeMGA = debits * fee;
    return {
      rate, totalToBuy, rechargeFee, buyMGA, debits, perDebitMGA, feePerDebitMGA: fee, fixedFeeMGA,
      cardLimitMGA: Number.isFinite(perDebitMGA) ? limit : 0,
      lastDebitMGA: buyMGA - (debits - 1) * (Number.isFinite(perDebitMGA) ? perDebitMGA : 0) + fee,
      debitMGA: buyMGA + fixedFeeMGA, debitMode: foreign ? 'foreign' : 'direct'
    };
  }

  // Réception : HELPEO reçoit `amount` en devise pour le client et lui remet des ariary.
  // Taux affiché : le taux VISA inverse, frais bancaires compris (5 127,30 / 1,0375 = 4 941,98). La commission
  // du palier est à part, dans sa ligne : elle n'est jamais fondue dans un taux affiché. Montant remis =
  // valeur au taux VISA moins la commission, arrondi en dessous ; `rate` (taux net) ne sert qu'à ce calcul,
  // jamais affiché. Marge = commission + frais divers (l'arrondi).
  function receiveVisaRate(base, cfg) { return base > 0 ? base / (1 + config(cfg).receiveVisaFeePercent / 100) : NaN; }
  function receive(amount, base, cfg) {
    const c = config(cfg), visaRate = receiveVisaRate(base, c);
    if (!(amount > 0) || !(visaRate > 0)) return null;
    const percent = commissionPercent(amount, c);
    const rate = visaRate * (1 - percent / 100);
    const payout = roundDown(amount * rate, c.receiveRoundTo);
    const grossMGA = amount * visaRate, marginMGA = grossMGA - payout;
    // Marge séparée : la commission, part du palier dans la valeur au taux VISA (à l'ariary près), et les
    // frais divers, le reste de la marge (l'arrondi du montant remis). Somme = marge.
    const commissionMGA = Math.min(Math.round(grossMGA * percent / 100), Math.floor(marginMGA));
    return { base, visaRate, percent, rate, payout, grossMGA, marginMGA, commissionMGA, otherFeesMGA: marginMGA - commissionMGA };
  }
  // Montant à recevoir (en devise, au centime supérieur) pour remettre au moins `target` MGA.
  function receiveForPayout(target, base, cfg) {
    if (!(target > 0) || !(base > 0)) return 0;
    const payout = a => receive(a, base, cfg)?.payout ?? 0;
    let low = 0, high = Math.max(1, target / base), guard = 0;
    while (payout(high) < target && guard++ < 40) high *= 2;
    for (let i = 0; i < 60; i++) { const mid = (low + high) / 2; if (payout(mid) >= target) high = mid; else low = mid; }
    const cents = Math.ceil(high * 100 - 1e-6) / 100;
    return payout(cents) >= target ? cents : Math.ceil(high * 100) / 100;
  }

  // Montant maximal envoyable avec un budget en ariary (recherche par dichotomie, arrondi à l'unité inférieure).
  function maxFromBudget(budget, rate, mode, cfg) {
    if (!(budget > 0) || !(rate > 0)) return 0;
    const total = a => client(a, rate, mode, cfg)?.total ?? Infinity;
    let low = 0, high = Math.max(1, budget / rate), guard = 0;
    while (total(high) < budget && guard++ < 40) high *= 2;
    for (let i = 0; i < 50; i++) { const mid = (low + high) / 2; if (total(mid) <= budget) low = mid; else high = mid; }
    return Math.floor(low);
  }

  const api = { DEFAULTS, CURRENCIES, FALLBACK_BASE, FALLBACK_RECEIVE, commissionPercent, clientRate, ownerRate, withdrawalFee, eurInCurrency, fundingFee, normalizeFundingMode, client, owner, maxFromBudget, receiveVisaRate, receive, receiveForPayout };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EpayPricing = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

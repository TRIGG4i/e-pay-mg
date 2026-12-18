// Mode TransferGo du calculateur : la préférence enregistrée reste intacte
// pendant « Modifier le calcul ». Le devis utilise son propre mode, puis le
// calculateur reprend le choix de l'utilisateur.
(function (root) {
  'use strict';
  const KEY = 'epayFundingMode';
  const known = mode => (mode === 'sepa' || mode === 'card' ? mode : null);
  const quoteMode = quote => (quote?.fundingMode === 'sepa' ? 'sepa' : 'card');

  function savedMode(storage) {
    try { return known(storage?.getItem?.(KEY)); } catch { return null; }
  }

  function beginQuoteEdit(state, quote, storage) {
    if (state.fundingEditBackup === undefined) {
      state.fundingEditBackup = savedMode(storage) || known(state.fundingMode);
    }
    state.fundingMode = quoteMode(quote);
    if (quote?.id) state.pendingQuoteId = quote.id;
    return state.fundingMode;
  }

  function restoreCalculatorFunding(state, storage) {
    const backup = state.fundingEditBackup;
    state.fundingEditBackup = undefined;
    state.fundingMode = savedMode(storage) || known(backup);
    state.pendingQuoteId = null;
    return state.fundingMode;
  }

  function cancelQuoteEdit(state, storage) {
    return restoreCalculatorFunding(state, storage);
  }

  function finishQuoteEdit(state, storage) {
    return restoreCalculatorFunding(state, storage);
  }

  function chooseFundingMode(state, mode, storage) {
    state.fundingMode = known(mode) || 'card';
    if (!state.pendingQuoteId) {
      try { storage?.setItem?.(KEY, state.fundingMode); } catch { /* mémoire pleine */ }
    }
    return state.fundingMode;
  }

  const api = { beginQuoteEdit, cancelQuoteEdit, finishQuoteEdit, chooseFundingMode, savedMode };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EpayQuoteFunding = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

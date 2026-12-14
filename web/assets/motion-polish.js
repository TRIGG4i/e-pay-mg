(() => {
  if (typeof setView !== "function" || typeof $ !== "function") return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const baseSetView = setView;
  const baseCloseQuote = typeof closeQuote === "function" ? closeQuote : null;
  const dock = document.querySelector(".dock");
  let indicator = null;
  let closingQuote = false;

  function ensureIndicator(){
    if (!dock) return null;
    if (indicator?.isConnected) return indicator;
    indicator = document.createElement("div");
    indicator.className = "dock-indicator";
    indicator.setAttribute("aria-hidden", "true");
    dock.prepend(indicator);
    return indicator;
  }

  function syncIndicator(immediate = false){
    const pill = ensureIndicator();
    // Le bouton actif visible : dans le dock du téléphone ou dans le menu latéral de l'ordinateur.
    const active = [...document.querySelectorAll(".nav-btn.active")].find(b => b.offsetWidth > 0);
    if (!pill) return;
    if (!active) { pill.style.opacity = "0"; return; }

    if (immediate) pill.classList.add("no-motion");
    pill.style.width = `${active.offsetWidth}px`;
    pill.style.height = `${active.offsetHeight}px`;
    pill.style.transform = `translate3d(${active.offsetLeft}px,${active.offsetTop}px,0)`;
    pill.style.opacity = "1";

    if (immediate) {
      requestAnimationFrame(() => pill.classList.remove("no-motion"));
    }
  }

  /*
   * Intentionally no page/card movement here.
   * Navigation swaps content immediately and only the dock indicator moves.
   * This avoids vestibular discomfort and keeps the visual landmarks fixed.
   */
  setView = function stableSetView(view){
    baseSetView(view);
    requestAnimationFrame(() => syncIndicator());
  };

  if (baseCloseQuote) {
    closeQuote = function smoothCloseQuote(){
      const sheet = $("quoteSheet");
      if (!sheet?.classList.contains("open") || reducedMotion.matches) {
        baseCloseQuote();
        return;
      }
      if (closingQuote) return;
      closingQuote = true;
      sheet.classList.add("closing");
      window.setTimeout(() => {
        baseCloseQuote();
        sheet.classList.remove("closing");
        closingQuote = false;
      }, 145);
    };
  }

  if ("ResizeObserver" in window && dock) {
    new ResizeObserver(() => syncIndicator(true)).observe(dock);
  }
  window.addEventListener("orientationchange", () => {
    window.setTimeout(() => syncIndicator(true), 100);
  }, { passive: true });
  window.addEventListener("resize", () => syncIndicator(true), { passive: true });
  // Passage téléphone ↔ ordinateur : le bouton actif peut changer (Clients, Réglages).
  window.matchMedia("(min-width:1024px)").addEventListener?.("change", () => requestAnimationFrame(() => syncIndicator(true)));

  requestAnimationFrame(() => syncIndicator(true));
})();
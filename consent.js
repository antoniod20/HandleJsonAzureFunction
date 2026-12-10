"use strict";
// Consent for browser storage (localStorage). The site sets no cookies; the only stored data are the
// converter preferences, written only after the visitor accepts. The choice itself is kept so the banner
// isn't shown again (strictly necessary). GitHub Pages serves every project of the account from the same
// origin, so only this site's own keys are ever removed, never localStorage.clear().
const Consent = (() => {
  const CHOICE_KEY = "toolkit:consent";
  const SITE_KEYS = ["appsettings-env:prefs"];

  function get() {
    try { return localStorage.getItem(CHOICE_KEY); } catch { return null; }
  }
  const allowed = () => get() === "granted";

  function set(choice) {
    try {
      if (choice === null) localStorage.removeItem(CHOICE_KEY);
      else localStorage.setItem(CHOICE_KEY, choice);
      if (choice !== "granted") SITE_KEYS.forEach(k => localStorage.removeItem(k));
    } catch { /* storage unavailable: nothing is stored anyway */ }
    document.dispatchEvent(new CustomEvent("consentchange", { detail: choice }));
  }

  function showBanner() {
    if (get() || document.querySelector(".consent")) return;
    const box = document.createElement("div");
    box.className = "consent";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Consenso alla memorizzazione");
    const text = document.createElement("p");
    text.append("Questo sito non usa cookie. Se accetti, ricorda nel tuo browser le impostazioni del convertitore " +
      "(formato, separatore, blacklist); il testo incollato non viene mai salvato. ");
    const link = document.createElement("a");
    link.href = "privacy.html";
    link.textContent = "Informativa privacy";
    text.append(link);
    const actions = document.createElement("div");
    for (const [label, choice] of [["Rifiuta", "denied"], ["Accetta", "granted"]]) {
      const b = document.createElement("button");
      b.textContent = label;
      b.addEventListener("click", () => { set(choice); box.remove(); });
      actions.append(b);
    }
    box.append(text, actions);
    document.body.append(box);
  }

  return { get, set, allowed, showBanner };
})();

"use strict";
const LABELS = { granted: "accettata: le impostazioni vengono ricordate", denied: "rifiutata: non viene salvato nulla" };

function showState() {
  document.getElementById("consentState").textContent = LABELS[Consent.get()] || "nessuna scelta (non viene salvato nulla)";
}

document.getElementById("grant").addEventListener("click", () => Consent.set("granted"));
document.getElementById("deny").addEventListener("click", () => Consent.set("denied"));
document.addEventListener("consentchange", showState);
showState();

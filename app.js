"use strict";
const $ = id => document.getElementById(id);
const left = $("left"), right = $("right"), status = $("status");

/* ---------- status bar ---------- */
// kind: "" | "warn" | "error"; details are listed after the message (first 3, full list in the tooltip)
function setStatus(msg, kind = "", details = []) {
  const shown = details.slice(0, 3).join(" · ") + (details.length > 3 ? ` · (+${details.length - 3} altri)` : "");
  status.textContent = details.length ? `${msg} ⚠ ${shown}` : msg;
  status.title = details.join("\n");
  status.className = kind;
}

/* ---------- preferences (options only, never the pasted content) ---------- */
const PREFS_KEY = "appsettings-env:prefs";
const DEFAULT_BLACKLIST = [
  "# Chiavi che il merge non deve mai toccare",
  "AzureWebJobsStorage",
  "FUNCTIONS_EXTENSION_VERSION",
  "FUNCTIONS_WORKER_RUNTIME",
  "APPLICATIONINSIGHTS_CONNECTION_STRING",
  "WEBSITE_*",
].join("\n");

// stored only with the visitor's consent (consent.js)
function loadPrefs() {
  if (!Consent.allowed()) return {};
  try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
}
function savePrefs() {
  if (!Consent.allowed()) return;
  const tab = document.querySelector('[role="tab"][aria-selected="true"]');
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      format: $("format").value, sep: $("sep").value, mergeFormat: $("mergeFormat").value,
      inferTypes: $("inferTypes").checked, tab: tab && tab.dataset.tab, blacklist: $("blacklist").value,
    }));
  } catch { /* storage unavailable: preferences simply aren't remembered */ }
}
function setSelect(sel, value) {
  if ([...sel.options].some(o => o.value === value)) sel.value = value;
}

/* ---------- editors: line numbers, highlight layer, synced scroll ---------- */
const textareas = document.querySelectorAll("textarea");

function updateLines(ta) {
  const n = ta.value.split("\n").length;
  $(ta.id + "-lines").textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n");
}

// one bar per line behind the textarea; marks[i] is null, "add" or "mod"
function setMarks(ta, marks) {
  const box = $(ta.id + "-marks");
  if (!box) return;
  const frag = document.createDocumentFragment();
  for (const m of marks || []) {
    const d = document.createElement("div");
    if (m) d.className = m;
    frag.appendChild(d);
  }
  box.replaceChildren(frag);
  box.style.transform = `translateY(${-ta.scrollTop}px)`;
}

let syncing = false;
function syncScroll(src, dst) {
  src.addEventListener("scroll", () => {
    if (syncing) return;
    syncing = true;
    dst.scrollTop = src.scrollTop;
    dst.scrollLeft = src.scrollLeft;
    requestAnimationFrame(() => syncing = false);
  });
}

textareas.forEach(ta => {
  let releaseTab = false;
  ta.addEventListener("input", () => { updateLines(ta); setMarks(ta, []); });
  ta.addEventListener("scroll", () => {
    $(ta.id + "-lines").scrollTop = ta.scrollTop;
    const marks = $(ta.id + "-marks");
    if (marks) marks.style.transform = `translateY(${-ta.scrollTop}px)`;
  });
  // Tab indents; Esc then Tab (or Shift+Tab) leaves the field, so keyboard users are never trapped
  ta.addEventListener("keydown", e => {
    if (e.key === "Escape") { releaseTab = true; return; }
    if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !releaseTab) {
      e.preventDefault();
      ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end");
      updateLines(ta);
      return;
    }
    releaseTab = false;
  });
  ta.addEventListener("blur", () => releaseTab = false);
});
syncScroll(left, right);
syncScroll(right, left);

/* ---------- convert ---------- */
function jsonToEnv() {
  const text = left.value.trim();
  if (!text) return setStatus("Il pannello sinistro è vuoto.", "error");
  let r;
  try { r = Core.jsonToEnv(text, { sep: $("sep").value, format: $("format").value }); }
  catch (e) { return setStatus("JSON non valido: " + e.message, "error"); }
  right.value = r.text;
  updateLines(right);
  setStatus(`Convertite ${r.count} variabili${r.notes.length ? " (" + r.notes.join("; ") + ")" : ""}.`);
}

function envToJson() {
  const text = right.value.trim();
  if (!text) return setStatus("Il pannello destro è vuoto.", "error");
  let r;
  try { r = Core.envToJson(text, { infer: $("inferTypes").checked }); }
  catch (e) { return setStatus("Formato variabili non valido: " + e.message, "error"); }
  left.value = r.text;
  updateLines(left);
  setStatus(`Convertite ${r.count} variabili in JSON.`, r.warnings.length ? "warn" : "", r.warnings);
}

/* ---------- merge ---------- */
let mergeState = null;

// keepChoices: re-run after a blacklist edit without resetting the checkboxes
function doMerge({ keepChoices = false } = {}) {
  const baseText = $("base").value.trim(), updText = $("upd").value.trim();
  if (!baseText) return setStatus("Il pannello Base è vuoto.", "error");
  if (!updText) return setStatus("Il pannello Aggiornamenti è vuoto.", "error");
  const sep = $("sep").value;
  let base, upd;
  try { base = Core.readSettings(baseText, sep); } catch (e) { return setStatus("Base non valida: " + e.message, "error"); }
  try { upd = Core.readSettings(updText, sep); } catch (e) { return setStatus("Aggiornamenti non validi: " + e.message, "error"); }

  const previous = keepChoices && mergeState ? new Map(mergeState.changes.map(c => [c.key, c.enabled])) : null;
  mergeState = { base, ...Core.computeMerge(base, upd, Core.parseBlacklist($("blacklist").value), previous) };
  renderChanges();
  applyMerge();
}

// builds the result from the base plus the changes still checked, highlighting what differs from the base
function applyMerge() {
  if (!mergeState) return;
  const { base, changes, unchanged } = mergeState;
  let fmt = $("mergeFormat").value;
  if (fmt === "same") fmt = base.kind;
  const opts = { wrapper: base.wrapper, infer: $("inferTypes").checked };
  const items = Core.applyChanges(base, changes);
  const result = Core.formatItems(items, fmt, opts);
  const baseline = Core.formatItems(base.items, fmt, opts).text;

  const out = $("out");
  out.value = result.text;
  updateLines(out);
  setMarks(out, Core.lineDiff(baseline, result.text));

  const count = type => changes.filter(c => c.type === type && c.enabled).length + "/" + changes.filter(c => c.type === type).length;
  setStatus(`Merge: ${count("mod")} modificate, ${count("add")} aggiunte, ${unchanged} invariate, ` +
    `${mergeState.protected.length} protette dalla blacklist, ${items.length} totali.`,
    result.warnings.length ? "warn" : "", result.warnings);
}

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function describe(c) {
  return c.type === "mod" ? `~ ${c.name}\n    ${c.from}\n  → ${c.to}` : `+ ${c.name} = ${c.to}`;
}

function renderChanges() {
  const box = $("changes"), { changes, protected: blocked } = mergeState;
  const nodes = [];
  if (!changes.length && !blocked.length) nodes.push(el("span", { className: "muted", textContent: "Nessuna differenza: la base è già aggiornata." }));
  if (changes.length) {
    nodes.push(el("h3", { textContent: "Da applicare" }));
    changes.forEach((c, i) => {
      const cb = el("input", { type: "checkbox", checked: c.enabled });
      cb.dataset.i = i;
      const lock = el("button", { type: "button", className: "key-action to-blacklist", textContent: "🔒",
        title: `Aggiungi ${c.name} alla blacklist` });
      lock.setAttribute("aria-label", lock.title);
      lock.dataset.i = i;
      nodes.push(el("div", { className: "item" },
        el("label", { className: `row ${c.type}` }, cb, el("span", { textContent: describe(c) })), lock));
    });
  }
  if (blocked.length) {
    nodes.push(el("h3", { textContent: "Protette dalla blacklist (ignorate)" }));
    const blText = $("blacklist").value;
    blocked.forEach((c, i) => {
      // unlocking only removes the line naming this key: wildcards/sections must be edited by hand
      const broad = Core.blacklistRules(blText, c.name).filter(r => !r.exact).map(r => r.pattern);
      const unlock = el("button", { type: "button", className: "key-action unlock", textContent: "🔓",
        title: broad.length ? `Protetta da ${broad.join(", ")}: modifica la blacklist a mano` : `Sblocca ${c.name}` });
      unlock.setAttribute("aria-label", unlock.title);
      if (broad.length) unlock.setAttribute("aria-disabled", "true");
      unlock.dataset.i = i;
      nodes.push(el("div", { className: "item" }, el("div", { className: "lock", textContent: "🔒 " + describe(c).slice(2) }), unlock));
    });
  }
  box.replaceChildren(...nodes);
}

// 🔒 on a change protects that key, 🔓 on a protected one releases it; then the merge is recomputed
$("changes").addEventListener("click", e => {
  const btn = e.target.closest(".key-action");
  if (!btn) return;
  const locking = btn.classList.contains("to-blacklist");
  const { name } = (locking ? mergeState.changes : mergeState.protected)[btn.dataset.i];
  if (btn.getAttribute("aria-disabled") === "true") return setStatus(`${name} non si può sbloccare da qui: è ${btn.title.replace(/^P/, "p")}.`, "warn");
  const bl = $("blacklist");
  bl.value = locking ? Core.addToBlacklist(bl.value, name) : Core.removeFromBlacklist(bl.value, name);
  updateLines(bl);
  if (locking) bl.scrollTop = bl.scrollHeight;
  savePrefs();
  doMerge({ keepChoices: true });
  $("changes").focus(); // the button is gone after the re-render
  status.textContent = `${name} ${locking ? "aggiunta alla" : "tolta dalla"} blacklist. ` + status.textContent;
});

$("changes").addEventListener("change", e => {
  if (!e.target.dataset.i) return;
  mergeState.changes[e.target.dataset.i].enabled = e.target.checked;
  applyMerge();
});
document.querySelectorAll("[data-all]").forEach(b => b.addEventListener("click", () => {
  if (!mergeState) return;
  mergeState.changes.forEach(c => c.enabled = b.dataset.all === "1");
  renderChanges();
  applyMerge();
}));

let blacklistTimer;
$("blacklist").addEventListener("input", () => {
  clearTimeout(blacklistTimer);
  blacklistTimer = setTimeout(() => {
    savePrefs();
    if (mergeState) doMerge({ keepChoices: true });
  }, 300);
});

/* ---------- tabs ---------- */
const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectTab(tab, focus = false) {
  tabs.forEach(t => {
    const on = t === tab;
    t.setAttribute("aria-selected", on);
    t.tabIndex = on ? 0 : -1;
    $(t.dataset.tab).hidden = !on;
  });
  document.querySelectorAll(".only-convert").forEach(e => e.hidden = tab.dataset.tab !== "convert-view");
  if (focus) tab.focus();
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => { selectTab(t); savePrefs(); });
  t.addEventListener("keydown", e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    selectTab(tabs[(i + step + tabs.length) % tabs.length], true);
    savePrefs();
  });
});

/* ---------- buttons and options ---------- */
$("doMerge").addEventListener("click", () => doMerge());
$("toEnv").addEventListener("click", jsonToEnv);
$("toJson").addEventListener("click", envToJson);
$("mergeFormat").addEventListener("change", () => { savePrefs(); applyMerge(); });
$("inferTypes").addEventListener("change", () => { savePrefs(); applyMerge(); });
["format", "sep"].forEach(id => $(id).addEventListener("change", savePrefs));
document.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($(b.dataset.copy).value); setStatus("Copiato negli appunti."); }
  catch { setStatus("Impossibile copiare negli appunti.", "error"); }
}));
document.querySelectorAll("[data-clear]").forEach(b => b.addEventListener("click", () => {
  const ta = $(b.dataset.clear);
  ta.value = "";
  updateLines(ta);
  setMarks(ta, []);
}));

/* ---------- init ---------- */
const prefs = loadPrefs();
setSelect($("format"), prefs.format);
setSelect($("sep"), prefs.sep);
setSelect($("mergeFormat"), prefs.mergeFormat);
$("inferTypes").checked = !!prefs.inferTypes;
$("blacklist").value = typeof prefs.blacklist === "string" ? prefs.blacklist : DEFAULT_BLACKLIST;
selectTab(tabs.find(t => t.dataset.tab === prefs.tab) || tabs[0]);
document.addEventListener("consentchange", savePrefs); // accepting saves the current options right away
Consent.showBanner();

left.value = JSON.stringify({
  IsEncrypted: false,
  Values: {
    AzureWebJobsStorage: "UseDevelopmentStorage=true",
    FUNCTIONS_WORKER_RUNTIME: "dotnet-isolated",
    Database: { ConnectionString: "Server=.;Database=Test", TimeoutSeconds: 30 },
    AllowedHosts: ["example.com", "contoso.com"]
  }
}, null, 2);
textareas.forEach(updateLines);

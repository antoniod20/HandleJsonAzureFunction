"use strict";
const $ = id => document.getElementById(id);
const status = $("status"), list = $("files");

// { id, file, bytes, pages, error } in merge order; everything stays in memory, nothing is uploaded
let entries = [];
let nextId = 1;

function setStatus(msg, kind = "") {
  status.textContent = msg;
  status.className = kind;
}

const formatSize = n => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/* ---------- loading ---------- */
async function addFiles(fileList) {
  const pdfs = [...fileList].filter(f => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
  const skipped = fileList.length - pdfs.length;
  if (!pdfs.length) return setStatus("Nessun PDF tra i file selezionati.", "error");
  setStatus(`Lettura di ${pdfs.length} file…`);

  const loaded = await Promise.all(pdfs.map(async file => {
    const entry = { id: nextId++, file, bytes: null, pages: 0, error: "" };
    try {
      entry.bytes = new Uint8Array(await file.arrayBuffer());
      entry.pages = (await PDFLib.PDFDocument.load(entry.bytes)).getPageCount();
    } catch (e) {
      entry.error = /encrypt/i.test(e.message) ? "protetto da password" : "PDF non valido";
    }
    return entry;
  }));
  entries.push(...loaded);
  render();

  const bad = loaded.filter(e => e.error).length;
  const parts = [`Aggiunti ${loaded.length - bad} file.`];
  if (bad) parts.push(`${bad} non leggibili, verranno esclusi.`);
  if (skipped) parts.push(`${skipped} ignorati perché non PDF.`);
  setStatus(parts.join(" "), bad || skipped ? "warn" : "");
}

/* ---------- list ---------- */
function render() {
  list.replaceChildren(...entries.map((e, i) => {
    const li = document.createElement("li");
    if (e.error) li.className = "invalid";
    const pos = document.createElement("span");
    pos.className = "pos";
    pos.textContent = i + 1;
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = e.file.name;
    name.title = e.file.name;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = e.error || `${e.pages} ${e.pages === 1 ? "pagina" : "pagine"} · ${formatSize(e.file.size)}`;
    li.append(pos, name, meta,
      button("↑", `Sposta su ${e.file.name}`, i === 0, () => move(i, -1)),
      button("↓", `Sposta giù ${e.file.name}`, i === entries.length - 1, () => move(i, 1)),
      button("✕", `Rimuovi ${e.file.name}`, false, () => { entries.splice(i, 1); render(); }));
    return li;
  }));

  const valid = entries.filter(e => !e.error);
  $("merge").disabled = valid.length === 0;
  $("clearAll").disabled = entries.length === 0;
  if (!entries.length) setStatus("Nessun file caricato.");
}

function button(text, label, disabled, onClick) {
  const b = document.createElement("button");
  b.textContent = text;
  b.setAttribute("aria-label", label);
  b.title = label;
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}

function move(i, delta) {
  const j = i + delta;
  [entries[i], entries[j]] = [entries[j], entries[i]];
  render();
  // keep keyboard focus on the same arrow of the moved file
  const btn = list.children[j].querySelectorAll("button")[delta < 0 ? 0 : 1];
  (btn.disabled ? list.children[j].querySelector("button:not(:disabled)") : btn).focus();
}

/* ---------- merge ---------- */
async function merge() {
  const valid = entries.filter(e => !e.error);
  if (!valid.length) return;
  const btn = $("merge");
  btn.disabled = true;
  setStatus("Unione in corso…");
  try {
    const out = await PDFLib.PDFDocument.create();
    for (const e of valid) {
      const src = await PDFLib.PDFDocument.load(e.bytes);
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(p => out.addPage(p));
    }
    const bytes = await out.save();
    let name = $("outName").value.trim().replace(/[\\/:*?"<>|]/g, "_") || "unito.pdf";
    if (!/\.pdf$/i.test(name)) name += ".pdf";
    download(new Blob([bytes], { type: "application/pdf" }), name);
    setStatus(`Scaricato ${name}: ${valid.length} file, ${out.getPageCount()} pagine, ${formatSize(bytes.length)}.`);
  } catch (e) {
    setStatus("Errore durante l'unione: " + e.message, "error");
  } finally {
    btn.disabled = false;
  }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* ---------- events ---------- */
$("pick").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", e => { addFiles(e.target.files); e.target.value = ""; });
$("merge").addEventListener("click", merge);
$("clearAll").addEventListener("click", () => { entries = []; render(); });

// drop anywhere on the page, highlight the drop zone
const zone = $("dropzone");
let dragDepth = 0;
document.addEventListener("dragenter", e => { if (e.dataTransfer.types.includes("Files")) { dragDepth++; zone.classList.add("over"); } });
document.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; zone.classList.remove("over"); } });
document.addEventListener("dragover", e => e.preventDefault());
document.addEventListener("drop", e => {
  e.preventDefault();
  dragDepth = 0;
  zone.classList.remove("over");
  if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
});

if (typeof PDFLib === "undefined") setStatus("Impossibile caricare la libreria PDF (vendor/pdf-lib.min.js).", "error");

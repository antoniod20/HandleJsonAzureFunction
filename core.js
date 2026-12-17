// Pure conversion logic, shared by the page (app.js) and the tests (node --test).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ---------- keys ---------- */
  // case-insensitive, numeric-aware (AllowedHosts__2 before AllowedHosts__10)
  const compareKeys = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }) || (a < b ? -1 : a > b ? 1 : 0);

  // .NET configuration keys are case-insensitive and ':' is equivalent to '__'
  const normKey = k => k.replace(/:/g, "__").toLowerCase();

  const CS_PREFIX = "connectionstrings__";
  const isConnectionString = name => normKey(name).startsWith(CS_PREFIX);

  function sortKeys(node) {
    if (node === null || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(sortKeys);
    const out = {};
    for (const k of Object.keys(node).sort(compareKeys)) out[k] = sortKeys(node[k]);
    return out;
  }

  /* ---------- JSON with comments ---------- */
  // index just past the closing quote of the string starting at i
  function endOfString(s, i) {
    for (let j = i + 1; j < s.length; j++) {
      if (s[j] === "\\") j++;
      else if (s[j] === '"') return j + 1;
    }
    return s.length;
  }

  // appsettings.json allows // and /* */ comments and trailing commas; string contents are never touched
  function stripJsonComments(s) {
    let noComments = "";
    for (let i = 0; i < s.length; i++) {
      const c = s[i], n = s[i + 1];
      if (c === '"') { const j = endOfString(s, i); noComments += s.slice(i, j); i = j - 1; }
      else if (c === "/" && n === "/") { while (i + 1 < s.length && s[i + 1] !== "\n") i++; }
      else if (c === "/" && n === "*") { const end = s.indexOf("*/", i + 2); i = end < 0 ? s.length : end + 1; }
      else noComments += c;
    }
    let out = "";
    for (let i = 0; i < noComments.length; i++) {
      const c = noComments[i];
      if (c === '"') { const j = endOfString(noComments, i); out += noComments.slice(i, j); i = j - 1; continue; }
      if (c === ",") {
        let j = i + 1;
        while (j < noComments.length && /\s/.test(noComments[j])) j++;
        if (noComments[j] === "}" || noComments[j] === "]") continue;
      }
      out += c;
    }
    return out;
  }

  const parseJson = text => JSON.parse(stripJsonComments(text));

  /* ---------- JSON -> flat pairs ---------- */
  function flatten(obj, sep, prefix = "", out = []) {
    if (obj !== null && typeof obj === "object") {
      const entries = Array.isArray(obj) ? obj.map((v, i) => [String(i), v]) : Object.entries(obj);
      if (entries.length === 0 && prefix) out.push([prefix, ""]);
      for (const [k, v] of entries) flatten(v, sep, prefix ? prefix + sep + k : k, out);
    } else if (prefix) {
      out.push([prefix, obj === null ? "" : String(obj)]);
    }
    return out;
  }

  function isLocalSettings(obj) {
    return !!obj && typeof obj === "object" && !Array.isArray(obj) && "Values" in obj && ("IsEncrypted" in obj || "Host" in obj);
  }

  // local.settings.json: "Values" plus "ConnectionStrings" as ConnectionStrings__<name>
  function flattenLocalSettings(obj, sep) {
    const pairs = flatten(obj.Values || {}, sep);
    const cs = obj.ConnectionStrings;
    const csPairs = cs && typeof cs === "object" ? flatten(cs, sep, "ConnectionStrings") : [];
    return { pairs: pairs.concat(csPairs), connectionStrings: csPairs.length };
  }

  /* ---------- env text -> flat pairs ---------- */
  function parseEnvText(text) {
    const t = text.trim();
    if (t.startsWith("[") || t.startsWith("{")) {
      const data = parseJson(t);
      if (Array.isArray(data)) {
        return data.map(item => {
          if (!item || typeof item !== "object" || !("name" in item)) throw new Error("ogni elemento deve avere 'name' e 'value'");
          return [String(item.name), item.value == null ? "" : String(item.value)];
        });
      }
      // plain flat object { "A__B": "x" }
      return Object.entries(data).map(([k, v]) => [k, v == null ? "" : String(v)]);
    }
    const pairs = [];
    t.split(/\r?\n/).forEach((line, i) => {
      const l = line.trim().replace(/^export\s+/, "");
      if (!l || l.startsWith("#")) return;
      const eq = l.indexOf("=");
      if (eq < 1) throw new Error(`riga ${i + 1}: manca '='`);
      let v = l.slice(eq + 1);
      if (/^".*"$/.test(v) || /^'.*'$/.test(v)) v = v.slice(1, -1);
      pairs.push([l.slice(0, eq).trim(), v]);
    });
    return pairs;
  }

  /* ---------- flat pairs -> JSON ---------- */
  // only values that survive the round trip unchanged: "1.10", "007", "1e5" stay strings
  function inferValue(v) {
    if (v === "true") return true;
    if (v === "false") return false;
    if (/^-?\d+(\.\d+)?$/.test(v) && String(Number(v)) === v) return Number(v);
    return v;
  }

  // objects whose keys are exactly 0..n-1 become arrays
  function toArrays(node) {
    if (node === null || typeof node !== "object") return node;
    for (const k of Object.keys(node)) node[k] = toArrays(node[k]);
    const keys = Object.keys(node);
    if (keys.length && keys.every((k, i) => k === String(i))) return keys.map(k => node[k]);
    return node;
  }

  // Returns { value, warnings }. A key that is both a value and a section (Logging=x, Logging__Level=y)
  // cannot exist in JSON: the section wins and the value is reported as discarded.
  function unflatten(pairs, { infer = false } = {}) {
    const warnings = [];
    const last = new Map();
    for (const [key, value] of pairs) {
      const nk = normKey(key);
      if (last.has(nk)) warnings.push(`Chiave duplicata "${key}": vale l'ultima occorrenza.`);
      last.set(nk, [key, value]);
    }
    const sections = new Set();
    for (const nk of last.keys()) {
      const parts = nk.split("__");
      for (let i = 1; i < parts.length; i++) sections.add(parts.slice(0, i).join("__"));
    }
    const root = {};
    for (const [nk, [key, value]] of last) {
      if (sections.has(nk)) {
        warnings.push(`"${key}" scartata: esistono anche sue sottochiavi (${key}__…), in JSON non può essere sia valore sia sezione.`);
        continue;
      }
      const parts = key.split(/__|:/);
      let node = root;
      parts.forEach((p, i) => {
        if (i === parts.length - 1) node[p] = infer ? inferValue(value) : value;
        else {
          if (!Object.prototype.hasOwnProperty.call(node, p) || node[p] === null || typeof node[p] !== "object") node[p] = {};
          node = node[p];
        }
      });
    }
    return { value: sortKeys(toArrays(root)), warnings };
  }

  /* ---------- output formats ---------- */
  function formatEnv(items, format) {
    if (format === "azure") return JSON.stringify(items.map(({ name, value, slotSetting }) => ({ name, value, slotSetting: !!slotSetting })), null, 2);
    return items.map(({ name, value }) => `${name}=${value}`).join("\n");
  }

  const sortItems = items => items.slice().sort((a, b) => compareKeys(a.name, b.name));

  // Reads any supported input: appsettings.json, local.settings.json, Azure Portal array, flat object, KEY=VALUE.
  function readSettings(text, sep) {
    const t = text.trim();
    const item = (name, value, slotSetting = false) => ({ name, value, slotSetting });
    if (t.startsWith("[") || t.startsWith("{")) {
      const data = parseJson(t);
      if (Array.isArray(data)) {
        return { kind: "azure", items: data.map(it => {
          if (!it || typeof it !== "object" || !("name" in it)) throw new Error("ogni elemento deve avere 'name' e 'value'");
          return item(String(it.name), it.value == null ? "" : String(it.value), !!it.slotSetting);
        }), connectionStrings: 0 };
      }
      if (isLocalSettings(data)) {
        const { pairs, connectionStrings } = flattenLocalSettings(data, sep);
        return { kind: "local", items: pairs.map(([n, v]) => item(n, v)), wrapper: data, connectionStrings };
      }
      return { kind: "json", items: flatten(data, sep).map(([n, v]) => item(n, v)), connectionStrings: 0 };
    }
    return { kind: "env", items: parseEnvText(t).map(([n, v]) => item(n, v)), connectionStrings: 0 };
  }

  // items -> text in the given format; returns { text, warnings }
  function formatItems(items, fmt, { wrapper = null, infer = false } = {}) {
    items = sortItems(items);
    if (fmt === "azure" || fmt === "env") return { text: formatEnv(items, fmt), warnings: [] };
    if (fmt === "local") {
      const values = {}, cs = {};
      for (const { name, value } of items) {
        if (isConnectionString(name)) cs[name.replace(/^ConnectionStrings(__|:)/i, "")] = value;
        else values[name] = value;
      }
      const out = { ...(wrapper || { IsEncrypted: false }), Values: values };
      if (Object.keys(cs).length) out.ConnectionStrings = cs;
      else delete out.ConnectionStrings;
      return { text: JSON.stringify(out, null, 2), warnings: [] };
    }
    const { value, warnings } = unflatten(items.map(i => [i.name, i.value]), { infer });
    return { text: JSON.stringify(value, null, 2), warnings };
  }

  /* ---------- conversions ---------- */
  function jsonToEnv(text, { sep = "__", format = "azure" } = {}) {
    let obj = parseJson(text);
    let pairs, notes = [];
    if (isLocalSettings(obj)) {
      const r = flattenLocalSettings(obj, sep);
      pairs = r.pairs;
      if (r.connectionStrings) notes.push(`incluse ${r.connectionStrings} connection string come ConnectionStrings${sep}<nome> (in .NET GetConnectionString le legge da lì)`);
    } else {
      pairs = flatten(obj, sep);
    }
    pairs.sort((a, b) => compareKeys(a[0], b[0]));
    return { text: formatEnv(pairs.map(([name, value]) => ({ name, value })), format), count: pairs.length, notes };
  }

  function envToJson(text, { infer = false } = {}) {
    const pairs = parseEnvText(text);
    const { value, warnings } = unflatten(pairs, { infer });
    return { text: JSON.stringify(value, null, 2), count: pairs.length, warnings };
  }

  /* ---------- blacklist ---------- */
  // One pattern per line, '#' comments. '*' is a wildcard; a plain name also covers its sub-keys
  // (Database protects Database__ConnectionString). Case-insensitive, ':' equals '__'.
  function parseBlacklist(text) {
    return text.split(/\r?\n/)
      .map(l => l.replace(/#.*/, "").trim())
      .filter(Boolean)
      .map(p => {
        const np = normKey(p);
        const rx = np.split("*").map(s => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
        return new RegExp(`^${rx}(__.*)?$`);
      });
  }
  const isProtected = (name, patterns) => patterns.some(rx => rx.test(normKey(name)));

  // appends the key as a new line, unless the blacklist already covers it
  function addToBlacklist(text, name) {
    if (isProtected(name, parseBlacklist(text))) return text;
    const body = text.replace(/\s+$/, "");
    return (body ? body + "\n" : "") + name;
  }

  // blacklist lines that protect the key: { line, pattern, exact } (exact = the line is the key itself)
  function blacklistRules(text, name) {
    const nk = normKey(name);
    return text.split(/\r?\n/)
      .map((l, line) => ({ line, pattern: l.replace(/#.*/, "").trim() }))
      .filter(r => r.pattern && isProtected(name, parseBlacklist(r.pattern)))
      .map(r => ({ ...r, exact: normKey(r.pattern) === nk }));
  }

  // removes only the lines naming exactly this key; wildcards and sections are left alone
  function removeFromBlacklist(text, name) {
    const drop = new Set(blacklistRules(text, name).filter(r => r.exact).map(r => r.line));
    return text.split(/\r?\n/).filter((_, i) => !drop.has(i)).join("\n");
  }

  /* ---------- merge ---------- */
  // Diff of the updates against the base. Protected keys are never modified nor added.
  function computeMerge(base, upd, patterns = [], previous = null) {
    const baseMap = new Map(base.items.map(it => [normKey(it.name), it]));
    const diff = new Map(), blocked = new Map();
    let unchanged = 0;
    for (const u of upd.items) {
      const k = normKey(u.name), ex = baseMap.get(k);
      let change;
      if (!ex) change = { type: "add", key: k, name: u.name, to: u.value, slotSetting: u.slotSetting };
      else {
        const slotSetting = upd.kind === "azure" ? u.slotSetting : ex.slotSetting;
        if (ex.value === u.value && slotSetting === ex.slotSetting) { unchanged++; diff.delete(k); blocked.delete(k); continue; }
        change = { type: "mod", key: k, name: ex.name, from: ex.value, to: u.value, slotSetting };
      }
      if (isProtected(change.name, patterns)) { blocked.set(k, change); diff.delete(k); }
      else { diff.set(k, change); blocked.delete(k); }
    }
    const order = (a, b) => (a.type === b.type ? compareKeys(a.name, b.name) : a.type === "mod" ? -1 : 1);
    const changes = [...diff.values()].sort(order)
      .map(c => ({ ...c, enabled: previous && previous.has(c.key) ? previous.get(c.key) : true }));
    return { changes, protected: [...blocked.values()].sort(order), unchanged };
  }

  function applyChanges(base, changes) {
    const map = new Map(base.items.map(it => [normKey(it.name), { ...it }]));
    for (const c of changes) if (c.enabled) map.set(c.key, { name: c.name, value: c.to, slotSetting: c.slotSetting });
    return [...map.values()];
  }

  /* ---------- line diff ---------- */
  // Marks for each line of b compared to a: null (equal), "mod" (replaces a removed line) or "add" (extra line).
  // Returns null when the texts are too large for the O(n*m) LCS.
  function lineDiff(aText, bText, maxCells = 4e6) {
    const a = aText.split("\n"), b = bText.split("\n");
    const n = a.length, m = b.length;
    if (n * m > maxCells) return null;
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    const marks = new Array(m).fill(null);
    let i = 0, j = 0, removed = 0, hunk = [];
    const flush = () => { hunk.forEach((k, idx) => marks[k] = idx < removed ? "mod" : "add"); hunk = []; removed = 0; };
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) { flush(); i++; j++; }
      else if (j < m && (i >= n || lcs[i][j + 1] >= lcs[i + 1][j])) hunk.push(j++);
      else { removed++; i++; }
    }
    flush();
    return marks;
  }

  return {
    compareKeys, normKey, sortKeys, stripJsonComments, flatten, isLocalSettings, parseEnvText, inferValue,
    unflatten, formatEnv, readSettings, formatItems, jsonToEnv, envToJson, parseBlacklist, isProtected, addToBlacklist, blacklistRules, removeFromBlacklist,
    computeMerge, applyChanges, lineDiff,
  };
});

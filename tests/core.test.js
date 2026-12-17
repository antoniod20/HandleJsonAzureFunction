const { test } = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../core.js");

test("jsonToEnv flattens nested sections and arrays, sorted", () => {
  const { text, count } = Core.jsonToEnv(`{ "B": { "X": 1 }, "A": ["h1", "h2"] }`, { sep: "__", format: "env" });
  assert.equal(count, 3);
  assert.equal(text, "A__0=h1\nA__1=h2\nB__X=1");
});

test("jsonToEnv produces the Azure Portal array", () => {
  const { text } = Core.jsonToEnv(`{ "A": "1" }`, { format: "azure" });
  assert.deepEqual(JSON.parse(text), [{ name: "A", value: "1", slotSetting: false }]);
});

test("local.settings.json uses Values and includes ConnectionStrings", () => {
  const input = `{ "IsEncrypted": false, "Values": { "A": "1" }, "ConnectionStrings": { "Db": "Server=x" } }`;
  const { text, notes } = Core.jsonToEnv(input, { format: "env" });
  assert.equal(text, "A=1\nConnectionStrings__Db=Server=x");
  assert.equal(notes.length, 1);
});

test("envToJson accepts KEY=VALUE, Azure array and flat object", () => {
  const expected = { A: { B: "1" }, C: "x=y" };
  for (const input of [
    "A__B=1\nC=x=y",
    "# comment\nexport A:B=\"1\"\nC=x=y",
    `[{"name":"A__B","value":"1"},{"name":"C","value":"x=y"}]`,
    `{"A__B":"1","C":"x=y"}`,
  ]) assert.deepEqual(JSON.parse(Core.envToJson(input).text), expected, input);
});

test("envToJson rebuilds arrays", () => {
  assert.deepEqual(JSON.parse(Core.envToJson("H__0=a\nH__1=b").text), { H: ["a", "b"] });
});

test("value and section on the same key: section wins, warning raised (any order)", () => {
  for (const input of ["Logging=x\nLogging__Level=y", "Logging__Level=y\nLogging=x"]) {
    const { text, warnings } = Core.envToJson(input);
    assert.deepEqual(JSON.parse(text), { Logging: { Level: "y" } });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Logging/);
  }
});

test("duplicate keys raise a warning and the last one wins", () => {
  const { text, warnings } = Core.envToJson("A=1\na=2");
  assert.deepEqual(JSON.parse(text), { a: "2" });
  assert.equal(warnings.length, 1);
});

test("inferValue only converts values that round-trip unchanged", () => {
  assert.equal(Core.inferValue("true"), true);
  assert.equal(Core.inferValue("false"), false);
  assert.equal(Core.inferValue("30"), 30);
  assert.equal(Core.inferValue("-2.5"), -2.5);
  for (const v of ["1.10", "0.0", "007", "-0", "1e5", "12345678901234567890", "True", ""]) assert.equal(Core.inferValue(v), v);
});

test("stripJsonComments removes comments and trailing commas but never touches strings", () => {
  const input = `{
    // line comment
    "a": "x,}", /* block */
    "b": "http://site/*not*/",
    "c": [1, 2,],
  }`;
  assert.deepEqual(JSON.parse(Core.stripJsonComments(input)), { a: "x,}", b: "http://site/*not*/", c: [1, 2] });
});

test("readSettings detects every format", () => {
  assert.equal(Core.readSettings(`[{"name":"A","value":"1","slotSetting":true}]`, "__").items[0].slotSetting, true);
  assert.equal(Core.readSettings(`{"IsEncrypted":false,"Values":{"A":"1"}}`, "__").kind, "local");
  assert.equal(Core.readSettings(`{"A":{"B":1}}`, "__").items[0].name, "A__B");
  assert.equal(Core.readSettings("A=1", "__").kind, "env");
});

test("blacklist: wildcards, sections, case and ':' are handled", () => {
  const p = Core.parseBlacklist("# comment\nAzureWebJobsStorage\nWEBSITE_*\nDatabase  # section\n");
  assert.ok(Core.isProtected("azurewebjobsstorage", p));
  assert.ok(Core.isProtected("WEBSITE_RUN_FROM_PACKAGE", p));
  assert.ok(Core.isProtected("Database__ConnectionString", p));
  assert.ok(Core.isProtected("Database:Timeout", p));
  assert.ok(!Core.isProtected("AzureWebJobsStorageX", p));
  assert.ok(!Core.isProtected("DatabaseName", p));
  assert.ok(!Core.isProtected("MyWEBSITE_X", p));
});

test("addToBlacklist appends a key only when not already covered", () => {
  assert.equal(Core.addToBlacklist("A\n\n", "B__C"), "A\nB__C");
  assert.equal(Core.addToBlacklist("", "B"), "B");
  assert.equal(Core.addToBlacklist("WEBSITE_*", "website_x"), "WEBSITE_*");
  assert.equal(Core.addToBlacklist("Database", "Database:Timeout"), "Database");
});

test("removeFromBlacklist drops only the exact key lines", () => {
  const text = "# keep me\nA\ndb:timeout  # note\nWEBSITE_*\nDb";
  assert.equal(Core.removeFromBlacklist(text, "A"), "# keep me\ndb:timeout  # note\nWEBSITE_*\nDb");
  assert.equal(Core.removeFromBlacklist(text, "Db__Timeout"), "# keep me\nA\nWEBSITE_*\nDb");
  assert.equal(Core.removeFromBlacklist(text, "WEBSITE_X"), text);
  assert.deepEqual(Core.blacklistRules(text, "Db__Timeout").map(r => [r.pattern, r.exact]), [["db:timeout", true], ["Db", false]]);
  assert.deepEqual(Core.blacklistRules(text, "Other"), []);
});

test("merge: modifies, adds, keeps unchanged, never touches protected keys", () => {
  const base = Core.readSettings("A=1\nB=2\nAzureWebJobsStorage=prod", "__");
  const upd = Core.readSettings("b=3\nC=4\nAzureWebJobsStorage=UseDevelopmentStorage=true\nSecret__X=1\nA=1", "__");
  const m = Core.computeMerge(base, upd, Core.parseBlacklist("AzureWebJobsStorage\nSecret"));
  assert.deepEqual(m.changes.map(c => [c.type, c.name]), [["mod", "B"], ["add", "C"]]);
  assert.deepEqual(m.protected.map(c => c.name), ["AzureWebJobsStorage", "Secret__X"]);
  assert.equal(m.unchanged, 1);
  const out = Core.formatItems(Core.applyChanges(base, m.changes), "env").text;
  assert.equal(out, "A=1\nAzureWebJobsStorage=prod\nB=3\nC=4");
});

test("merge keeps unchecked changes out and remembers previous choices", () => {
  const base = Core.readSettings("A=1", "__"), upd = Core.readSettings("A=2\nB=1", "__");
  const m = Core.computeMerge(base, upd, [], new Map([["a", false]]));
  assert.equal(m.changes.find(c => c.key === "a").enabled, false);
  assert.equal(Core.formatItems(Core.applyChanges(base, m.changes), "env").text, "A=1\nB=1");
});

test("formatItems rebuilds local.settings.json with ConnectionStrings", () => {
  const base = Core.readSettings(`{"IsEncrypted":false,"Values":{"A":"1"},"ConnectionStrings":{"Db":"x"}}`, "__");
  const out = JSON.parse(Core.formatItems(base.items, "local", { wrapper: base.wrapper }).text);
  assert.deepEqual(out, { IsEncrypted: false, Values: { A: "1" }, ConnectionStrings: { Db: "x" } });
});

test("lineDiff marks added and replaced lines", () => {
  assert.deepEqual(Core.lineDiff("a\nb\nc", "a\nB\nc\nd"), [null, "mod", null, "add"]);
  assert.deepEqual(Core.lineDiff("a\nb\nc", "a\nB\nX\nc"), [null, "mod", "add", null]);
  assert.deepEqual(Core.lineDiff("a", "a"), [null]);
  assert.equal(Core.lineDiff("a\nb", "c\nd", 2), null);
});

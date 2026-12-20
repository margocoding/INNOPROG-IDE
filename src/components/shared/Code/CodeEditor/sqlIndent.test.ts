import { EditorState } from "@codemirror/state";
import { indentOnInput, indentRange, indentUnit } from "@codemirror/language";
import { insertNewlineAndIndent } from "@codemirror/commands";
import { editorLanguage } from "./editorLanguage";

async function editor(doc: string, unit = "    ") {
  return EditorState.create({ doc, selection: { anchor: doc.length },
    extensions: [await editorLanguage("sql"), indentUnit.of(unit), indentOnInput()] });
}

it.each([
  ["SELECT", 4], ["SELECT DISTINCT", 4], ["select a,", 4], ["SELECT a", 0],
  ["SELECT\n    a, -- FROM;", 4], ["SELECT\n    CASE", 8],
  ["SELECT\n    CASE city\n        WHEN 1 THEN 'END' ", 8],
  ["SELECT\n    CASE WHEN a THEN", 12], ["SELECT\n    CASE WHEN a THEN 1 END AS city", 0],
  ["SELECT * FROM", 4], ["FROM users", 0], ["SELECT 1; -- select", 0],
  ["SELECT * FROM (", 4], ["WITH t AS (\n    SELECT", 8],
  ["SELECT * FROM t WHERE", 4], ["WHERE a AND", 4], ["ORDER BY", 4],
  ["SELECT sum(", 4], ["SELECT 1 UNION ALL", 0],
])("indents Enter after %s", async (doc, count) => {
  let state = await editor(doc);
  insertNewlineAndIndent({ state, dispatch: tr => { state = tr.state; } });
  expect(state.doc.line(state.doc.lines).text).toBe(" ".repeat(count));
});

it.each(["FROM", "left", "JOIN", "WHERE", "GROUP", "having", "ORDER", "LIMIT", "UNION"])("realigns typed %s", async keyword => {
  const state = await editor("SELECT\n    name\n    ");
  const next = state.update({changes: {from: state.doc.length, insert: keyword},
    selection: {anchor: state.doc.length + keyword.length}, userEvent: "input.type"}).state;
  expect(next.doc.line(3).text).toBe(keyword);
});

it.each([
  `SELECT
    CASE
        WHEN city = 'Krasnodar' THEN 'south'
        WHEN city in ('Moscow','Tula') THEN 'center'
        ELSE 'other'
    END AS region,
    COUNT(*) AS n
FROM orders
LEFT JOIN users
    ON users.id = orders.id
        AND users.active
WHERE
    paid = 1
    OR amount > 10
GROUP BY
    region
HAVING COUNT(*) > 2
ORDER BY n;`,
  `WITH t AS (
    SELECT
        CASE x
            WHEN 1 THEN
                CASE
                    WHEN y THEN 2
                    ELSE 3
                END
            ELSE 4
        END AS n
    FROM data
)
SELECT *
FROM t;`,
  `SELECT
    'CASE; FROM' AS name,
    "END",
    sum(
        amount
    ) AS total
FROM t;`,
])("formats nested SQL consistently", async expected => {
  const state = await editor(expected.replace(/^ +/gm, ""));
  const after = state.update({changes: indentRange(state, 0, state.doc.length)}).state;
  expect(after.doc.toString()).toBe(expected);
  expect(indentRange(after, 0, after.doc.length).empty).toBe(true);
});

it.each(["JOIN", "INNER JOIN", "LEFT OUTER JOIN", "RIGHT JOIN", "FULL OUTER JOIN", "CROSS JOIN", "NATURAL JOIN"])("places %s alongside FROM at a custom indent width", async join => {
  const predicate = /CROSS|NATURAL/.test(join) ? "" : "\n  ON t.id = u.id";
  const expected = "SELECT\n  t.id\nFROM t\n" + join + " u" + predicate + "\nWHERE t.id > 0;";
  const state = await editor(expected.replace(/^ +/gm, ""), "  ");
  expect(state.update({ changes: indentRange(state, 0, state.doc.length) }).state.doc.toString()).toBe(expected);
});

it("preserves multiline strings and comments, and resets after semicolons", async () => {
  const doc = "SELECT\n    'first\n  FROM\nEND',\n    /* ignored\n   SELECT */\n    x\nFROM users;\nSELECT\n    y;";
  const state = await editor(doc);
  expect(state.update({ changes: indentRange(state, 0, state.doc.length) }).state.doc.toString()).toBe(doc);
});

it("creates space inside paired subquery parentheses and aligns the closing delimiter", async () => {
  const doc = "WITH t AS ()";
  let state = await editor(doc);
  state = state.update({ selection: { anchor: doc.length - 1 } }).state;
  insertNewlineAndIndent({ state, dispatch: tr => { state = tr.state; } });
  expect(state.doc.toString()).toBe("WITH t AS (\n    \n)");
});

it("keeps window clauses and nested function arguments aligned", async () => {
  const expected = `SELECT
    ROW_NUMBER() OVER (
        PARTITION BY user_id
        ORDER BY created_at
    ) AS n,
    SUM(amount) AS total
FROM t;`;
  const state = await editor(expected.replace(/^ +/gm, ""));
  expect(state.update({ changes: indentRange(state, 0, state.doc.length) }).state.doc.toString()).toBe(expected);
});

import { completionStatus, currentCompletions, startCompletion, hasNextSnippetField } from "@codemirror/autocomplete";
import { indentOnInput, indentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { waitFor } from "@testing-library/react";
import { editorCompletion } from "./completionKeys";
import { editorLanguage } from "./editorLanguage";
import { learning } from "./learning";
import { sqlTemplates, sqlHelp } from "./sqlLearning";

async function editor(doc: string) {
  const view = new EditorView({doc, selection: {anchor: doc.length}, extensions: [
    await editorLanguage("sql"), editorCompletion, learning("sql", true, true),
    indentUnit.of("    "), indentOnInput(), EditorState.allowMultipleSelections.of(true),
  ]});
  startCompletion(view);
  return view;
}
function press(view: EditorView, key: string) {
  return runScopeHandlers(view, new KeyboardEvent("keydown", { key }), "editor");
}

it.each([
  ["cas", "CASE", "CASE\n    WHEN"], ["CAS", "CASE", "CASE\n    WHEN"],
  ["sel", "SELECT", "SELECT * FROM"], ["lef", "LEFT", "LEFT JOIN table_name\n    ON"],
  ["joi", "JOIN", "JOIN table_name\n    ON"], ["grou", "GROUP", "GROUP BY"],
  ["ord", "ORDER", "ORDER BY"], ["cou", "COUNT", "COUNT(*)"],
  ["lim", "LIMIT", "LIMIT 10 OFFSET 0"], ["wit", "WITH", "WITH cte AS ("],
])("accepts %s with Enter alongside native SQLite suggestions", async (prefix, label, expected) => {
  const view = await editor(prefix);
  try {
    await waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    const options = currentCompletions(view.state);
    expect(options[0]).toMatchObject({label, type: "snippet"});
    expect(options.filter(o => o.label === label && o.type !== "snippet")).toHaveLength(1);
    expect(press(view, "Enter")).toBe(true);
    expect(view.state.doc.toString().startsWith(expected)).toBe(true);
    expect(hasNextSnippetField(view.state)).toBe(false);
  } finally { view.destroy(); }
});

it("keeps CASE fields at the surrounding SELECT indentation on Tab", async () => {
  const view = await editor("SELECT\n    cas");
  try {
    await waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    press(view, "Tab");
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("condition_1");
    view.dispatch(view.state.replaceSelection("city = 'Krasnodar'"));
    press(view, "Tab");
    view.dispatch(view.state.replaceSelection("'south'"));
    press(view, "Enter");
    expect(view.state.doc.line(3).text).toBe("        WHEN city = 'Krasnodar' THEN 'south'");
    expect(view.state.doc.line(6).text).toBe("    END");
  } finally { view.destroy(); }
});

it.each(["SELECT 'cas", "SELECT t.cas", 'SELECT "cas', "-- cas", "/* cas", "CROSS joi", "NATURAL joi"])("does not inject an unrelated template in %s", async doc => {
  const view = await editor(doc);
  try {
    await waitFor(() => expect(completionStatus(view.state)).not.toBe("pending"));
    expect(currentCompletions(view.state).some(o => o.type === "snippet")).toBe(false);
  } finally { view.destroy(); }
});

it("explains every SQL template", () => {
  for (const name of Object.keys(sqlTemplates)) expect(sqlHelp[name]).toContain("\n");
});

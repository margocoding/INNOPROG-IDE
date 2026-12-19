import { runtimeIssue } from "./diagnostics";
test("uses the innermost Python frame and editor padding", () => {
  expect(
    runtimeIssue(
      'File "main.py", line 3\n File "main.py", line 7\nValueError: bad input',
      1,
    ),
  ).toEqual({ line: 8, column: 1, message: "ValueError: bad input" });
  expect(
    runtimeIssue("File \"<stdin>\", line 1\nSyntaxError: expected ':'")
      ?.message,
  ).toContain("двоеточие");
});
test("maps compiler columns and ignores plain output", () => {
  expect(runtimeIssue("/tmp/main.cpp:8:13: error: expected ;")).toMatchObject({
    line: 8,
    column: 13,
  });
  expect(runtimeIssue("42")).toBeUndefined();
  expect(runtimeIssue("main.py:0")).toBeUndefined();
});

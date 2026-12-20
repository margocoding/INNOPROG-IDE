import { Language } from "../../../../types/task";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as Y from "yjs";
import { language as activeLanguage } from "@codemirror/language";
import { SearchQuery, replaceAll, setSearchQuery, selectNextOccurrence } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { yUndoManagerKeymap } from "y-codemirror.next";
import CodeEditor from "./CodeEditor";

jest.mock("@heroui/react", () => ({
  Select: ({ children, onChange, ...props }: any) => (
    <select
      aria-label={props["aria-label"]}
      onChange={onChange}
      disabled={props.isDisabled}
    >
      {children}
    </select>
  ),
  SelectItem: ({ children }: any) => <option>{children}</option>,
}));

describe("CodeEditor", () => {
  const props = {
    value: "print(1)",
    onChange: jest.fn(),
    setCurrentCode: jest.fn(),
    disabled: false,
    handleLanguageChange: jest.fn(),
    isWebSocket: false,
  };

  beforeAll(() => {
    (global as any).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  beforeEach(() => jest.clearAllMocks());

  it.each(Object.values(Language))("leaves a blank line after pasting over all %s code", language => {
    const { container } = render(<CodeEditor {...props} language={language} />);
    const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
    const replace = (insert: string) => act(() => view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert }, userEvent: "input.paste",
    }));
    replace("one\ntwo");
    expect(view.state.doc.toString()).toBe("one\ntwo\n");
    replace("three\n");
    expect(view.state.doc.toString()).toBe("three\n");
    replace("four\n\n");
    expect(view.state.doc.toString()).toBe("four\n\n");
  });

  it("changes only pastes at the editable end and keeps the fixed suffix", () => {
    const { container } = render(<CodeEditor {...props} language="py" value="ab" codeAfter={"\n# end"} />);
    const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
    act(() => view.dispatch({ changes: { from: 1, insert: "x" }, userEvent: "input.paste" }));
    expect(view.state.doc.toString()).toBe("axb\n# end");
    act(() => view.dispatch({ changes: { from: 3, insert: "y" }, userEvent: "input.paste" }));
    expect(view.state.doc.toString()).toBe("axby\n\n# end");
  });

  it("renders an editable editor and language/file controls", () => {
    const { container } = render(<CodeEditor {...props} language="py" isTeacher />);
    expect(container.querySelector(".cm-editor")).toBeInTheDocument();
    expect(screen.getByText(/\.py/)).toBeInTheDocument();
    expect(screen.getByTestId("code-editor-shell")).toHaveClass(
      "overflow-clip",
    );
  });

  it("opens history before the macOS delete-group shortcut can change code", () => {
    const { container } = render(<CodeEditor {...props} language="py" />);
    const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
    const modal = document.querySelector<HTMLDialogElement>(".ide-history")!;
    modal.showModal = jest.fn();
    const handler = jest.fn();
    view.contentDOM.addEventListener("keydown", handler);
    act(() => view.dispatch({ selection: { anchor: view.state.doc.length } }));
    const before = view.state.doc.toString();
    fireEvent.keyDown(view.contentDOM, { ctrlKey: true, altKey: true, key: "h", code: "KeyH" });
    expect(modal.showModal).toHaveBeenCalledTimes(1);
    expect(handler).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe(before);
  });

  it.each([false,true])("replaces matches only inside editable code, room=%s", (room) => {
    const saved = new Y.Doc();
    saved.getText("codemirror").insert(0, "x = 0\nx += x\nprint(x)");
    const {container} = render(<CodeEditor {...props} language="py" value="x += x"
      codeBefore={"x = 0\n"} codeAfter={"\nprint(x)"} isWebSocket={room}
      updatesFromProps={room ? [Y.encodeStateAsUpdate(saved)] : undefined} />);
    const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
    act(() => {
      view.dispatch({effects:setSearchQuery.of(new SearchQuery({search:"x",replace:"count"}))});
      replaceAll(view);
    });
    expect(view.state.doc.toString()).toBe("x = 0\ncount += count\nprint(x)");
  });

  it("keeps all cursor ranges when editing repeated words", () => {
    const {container} = render(<CodeEditor {...props} language="py" value="score = score + 1" />);
    const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
    act(() => {
      view.dispatch({selection:{anchor:0,head:5}});
      selectNextOccurrence(view);
      view.dispatch(view.state.replaceSelection("result"));
    });
    expect(view.state.doc.toString()).toBe("result = result + 1");
  });

  it("adds Java syntax to the existing editor when its parser is ready", async () => {
    const { container } = render(<CodeEditor {...props} language="java" value="class Main {}" />);
    const element = container.querySelector(".cm-editor")!;
    const view = EditorView.findFromDOM(element)!;

    await waitFor(() => expect(view.state.facet(activeLanguage)?.name).toBe("java"));
    expect(container.querySelector(".cm-editor")).toBe(element);
    expect(view.state.doc.toString()).toBe("class Main {}");
  });

  it("answers a parent code request only for the current task and allowed source", async () => {
    const postMessage = jest.fn();
    const originalParent = window.parent;
    const originalSearch = window.location.search;
    const originalReferrer = document.referrer;
    const parentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(window, "parent", { configurable: true, value: parentWindow });
    Object.defineProperty(document, "referrer", { configurable: true, value: "https://app.innoprog.ru/courses" });
    window.history.replaceState({}, "", "/?task_id=42");
    try {
      const { container } = render(<CodeEditor {...props} language="py" value="print(42)"
        codeBefore={"# fixed header\n"} codeAfter={"\nprint(check_result())"} />);
      const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
      expect(view.state.doc.toString()).toBe("# fixed header\nprint(42)\nprint(check_result())");
      await waitFor(() => expect(document.querySelector(".cm-content")?.textContent).toContain("print(42)"));
      const request = { type: "innoprog:get-editor-code", version: 1, requestId: "request-1", taskId: "42", revision: "42:1" };
      window.dispatchEvent(new MessageEvent("message", { data: request, origin: "https://evil.example", source: parentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: { ...request, taskId: "99" }, origin: "https://app.innoprog.ru", source: parentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: { ...request, taskId: 42 }, origin: "https://app.innoprog.ru", source: parentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: { ...request, revision: {} }, origin: "https://app.innoprog.ru", source: parentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: { ...request, requestId: "" }, origin: "https://app.innoprog.ru", source: parentWindow }));
      window.dispatchEvent(new MessageEvent("message", { data: { ...request, private_diagnostic: "unexpected" }, origin: "https://app.innoprog.ru", source: parentWindow }));
      expect(postMessage).not.toHaveBeenCalled();
      window.dispatchEvent(new MessageEvent("message", { data: request, origin: "https://app.innoprog.ru", source: parentWindow }));
      expect(postMessage).toHaveBeenCalledWith({
        source: "innoprog-ide", type: "innoprog:editor-code-ready", version: 1,
        requestId: "request-1", taskId: "42", revision: "42:1", code: "print(42)",
      }, "https://app.innoprog.ru");
    } finally {
      Object.defineProperty(window, "parent", { configurable: true, value: originalParent });
      Object.defineProperty(document, "referrer", { configurable: true, value: originalReferrer });
      window.history.replaceState({}, "", `/${originalSearch}`);
    }
  });

  it("adds protected suffix to a restored single-test room without changing learner text", async () => {
    const ydoc = new Y.Doc();
    ydoc.getText("codemirror").insert(0, "class PurpleRobot: pass");
    let liveDoc: Y.Doc | null = null;
    const onChange = jest.fn();
    const suffix = "\n\nprint(-robot1)\n\n";
    render(<CodeEditor {...props} value="class PurpleRobot: pass" onChange={onChange}
      language="py" isWebSocket updatesFromProps={[Y.encodeStateAsUpdate(ydoc)]}
      onYDocReady={(doc) => { liveDoc = doc; }} isCollaborativeStateReady
      canInitializeCollaborativeCode ensureCollaborativeWrappers codeAfter={suffix} />);
    await waitFor(() => expect(liveDoc?.getText("codemirror").toString()).toBe("class PurpleRobot: pass" + suffix));
    act(() => liveDoc!.getText("codemirror").insert("class PurpleRobot: pass".length, " # edit"));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("class PurpleRobot: pass # edit"));
    expect(liveDoc!.getText("codemirror").toString().split("print(-robot1)")).toHaveLength(2);
  });

  it("rejects local changes to shared protected blocks but permits learner edits", async () => {
    const saved = new Y.Doc(); const suffix = "\n\nprint(-robot1)\n\n";
    saved.getText("codemirror").insert(0, "solution" + suffix);
    const onChange = jest.fn();
    const { container } = render(<CodeEditor {...props} value="solution" onChange={onChange}
      language="py" isWebSocket updatesFromProps={[Y.encodeStateAsUpdate(saved)]}
      isCollaborativeStateReady ensureCollaborativeWrappers codeAfter={suffix} />);
    const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
    await waitFor(() => expect(view.state.doc.toString()).toBe("solution" + suffix));
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "extra" }, userEvent: "input" }));
    expect(view.state.doc.toString()).toBe("solution" + suffix);
    act(() => view.dispatch({ changes: { from: 10, to: 15, insert: "damaged" }, userEvent: "input" }));
    expect(view.state.doc.toString()).toBe("solution" + suffix);
    act(() => view.dispatch({ changes: { from: 8, insert: " # edit" }, userEvent: "input" }));
    expect(view.state.doc.toString()).toBe("solution # edit" + suffix);
    expect(onChange).toHaveBeenCalledWith("solution # edit");
  });

  it("does not undo protected-block migration when room readiness arrives later", async () => {
    const saved = new Y.Doc(); saved.getText("codemirror").insert(0, "solution");
    const suffix = "\n\nprint(-robot1)\n\n";
    const sharedProps = { ...props, value: "solution", language: "py", isWebSocket: true,
      updatesFromProps: [Y.encodeStateAsUpdate(saved)], ensureCollaborativeWrappers: true,
      canInitializeCollaborativeCode: true, codeAfter: suffix };
    const { container, rerender } = render(<CodeEditor {...sharedProps} isCollaborativeStateReady={false} />);
    rerender(<CodeEditor {...sharedProps} isCollaborativeStateReady />);
    const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
    await waitFor(() => expect(view.state.doc.toString()).toBe("solution" + suffix));
    act(() => { yUndoManagerKeymap.find(binding => binding.key === "Mod-z")!.run!(view); });
    expect(view.state.doc.toString()).toBe("solution" + suffix);
  });

  it("keeps learner edits current and shows the protected test before a room teacher joins", async () => {
    const saved = new Y.Doc(); saved.getText("codemirror").insert(0, "class PurpleRobot: pass");
    let live: Y.Doc | null = null; const onChange = jest.fn();
    render(<CodeEditor {...props} value="class PurpleRobot: pass" onChange={onChange}
      language="py" isWebSocket updatesFromProps={[Y.encodeStateAsUpdate(saved)]}
      onYDocReady={(doc) => { live = doc; }} isCollaborativeStateReady
      ensureCollaborativeWrappers codeAfter="\n\nprint(-robot1)\n\n" />);
    expect(screen.getByTestId("restored-room-suffix")).toHaveTextContent("print(-robot1)");
    act(() => live!.getText("codemirror").insert("class PurpleRobot: pass".length, " # edit"));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("class PurpleRobot: pass # edit"));
    expect(live!.getText("codemirror").toString()).not.toContain("print(-robot1)");
  });

  it("uses semantic config filenames instead of treating every YAML file as Compose", () => {
    const generic = render(<CodeEditor {...props} language="yaml" />);
    expect(screen.getByText("config.yaml")).toBeInTheDocument();
    generic.unmount();

    render(<CodeEditor {...props} language="yaml" fileName="compose.yaml" />);
    expect(screen.getByText("compose.yaml")).toBeInTheDocument();
  });

  it("switches language through the teacher selector", () => {
    const { container } = render(<CodeEditor {...props} language="py" isTeacher />);
    const select = container.querySelector("select") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "Python" } });
    expect(props.handleLanguageChange).toHaveBeenCalled();
  });

  it("lets a non-owner select the room language and preserves language locks", () => {
    const { rerender } = render(
      <CodeEditor {...props} language="py" isWebSocket isTeacher={false} />,
    );
    expect(screen.getByRole("combobox")).toBeEnabled();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "JavaScript" } });
    expect(props.handleLanguageChange).toHaveBeenCalled();
    rerender(<CodeEditor {...props} language="py" isWebSocket isTeacher={false} languageLocked />);
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("renders read-only and HTML variants", () => {
    const first = render(
      <CodeEditor {...props} language="html" readOnly codeBefore="<main>" codeAfter="</main>" />,
    );
    expect(first.container.querySelector(".cm-editor")).toBeInTheDocument();
    first.unmount();
    render(<CodeEditor {...props} language="bash" disabled />);
  });

  it("imports a code file, detects its language and merges content", async () => {
    const { container } = render(
      <CodeEditor {...props} language="py" isTeacher value="existing" />,
    );
    const file = new File(["const x = 1"], "script.js", {
      type: "text/javascript",
    });
    Object.defineProperty(file, "text", {
      value: jest.fn().mockResolvedValue("const x = 1"),
    });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByText("script.py");
    await waitFor(() => expect(props.handleLanguageChange).toHaveBeenCalled());
    expect(props.onChange).toHaveBeenCalledWith(expect.stringContaining("const x = 1"));
  });

  it("does not switch a collaborative room to an unsupported config language", async () => {
    const { container } = render(
      <CodeEditor {...props} language="py" isTeacher isWebSocket value="existing" />,
    );
    const file = new File(["services: {}"], "compose.yaml", {
      type: "application/yaml",
    });
    Object.defineProperty(file, "text", {
      value: jest.fn().mockResolvedValue("services: {}"),
    });

    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    });

    await waitFor(() => expect(props.onChange).toHaveBeenCalled());
    expect(props.handleLanguageChange).not.toHaveBeenCalled();
  });

  it("rejects oversized imports and downloads editable code", () => {
    const alert = jest.spyOn(window, "alert").mockImplementation();
    const createObjectURL = jest.fn(() => "blob:test");
    const revokeObjectURL = jest.fn();
    Object.defineProperty(URL, "createObjectURL", {
      value: createObjectURL, configurable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeObjectURL, configurable: true,
    });
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation();
    const { container } = render(<CodeEditor {...props} language="py" value="print(2)" />);
    const tooLarge = new File(["x"], "large.py");
    Object.defineProperty(tooLarge, "size", { value: 3 * 1024 * 1024 });
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [tooLarge] },
    });
    expect(alert).toHaveBeenCalledWith(expect.stringContaining("слишком большой"));
    fireEvent.click(screen.getByLabelText("Скачать код"));
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });

  it("synchronizes external values without recreating the editor", () => {
    const { container, rerender } = render(
      <CodeEditor {...props} value="first" language="java" />,
    );
    rerender(<CodeEditor {...props} value="second" language="java" />);
    expect(container.querySelector(".cm-content")?.textContent).toContain("second");
  });

  it("seeds an empty collaborative document only after room recovery is ready", () => {
    const onSendUpdate = jest.fn();
    let document: Y.Doc | null = null;
    const seed = "<!DOCTYPE html><html><body></body></html>";
    const { container, rerender } = render(
      <CodeEditor
        {...props}
        value=""
        language="html"
        isWebSocket
        joinedCode=""
        allowLegacyCodeSeed={false}
        canInitializeCollaborativeCode
        isCollaborativeStateReady
        onSendUpdate={onSendUpdate}
        onYDocReady={(value) => { document = value; }}
      />,
    );

    expect(container.querySelector(".cm-content")?.textContent).toBe("");
    expect(onSendUpdate).not.toHaveBeenCalled();

    rerender(
      <CodeEditor
        {...props}
        value={seed}
        language="html"
        isWebSocket
        joinedCode=""
        allowLegacyCodeSeed={false}
        collaborativeCodeSeed={seed}
        canInitializeCollaborativeCode
        isCollaborativeStateReady
        onSendUpdate={onSendUpdate}
        onYDocReady={(value) => { document = value; }}
      />,
    );

    expect(container.querySelector(".cm-content")?.textContent).toBe("");
    expect(onSendUpdate).not.toHaveBeenCalled();

    rerender(
      <CodeEditor
        {...props}
        value={seed}
        language="html"
        isWebSocket
        joinedCode=""
        allowLegacyCodeSeed
        collaborativeCodeSeed={seed}
        canInitializeCollaborativeCode
        isCollaborativeStateReady
        onSendUpdate={onSendUpdate}
        onYDocReady={(value) => { document = value; }}
      />,
    );

    expect((document as Y.Doc).getText("codemirror").toString()).toBe(seed);
    expect(container.querySelector(".cm-content")?.textContent).toContain("DOCTYPE html");
    expect(onSendUpdate).toHaveBeenCalledTimes(1);
  });

  it("does not let a non-initiator seed a collaborative document", () => {
    const onSendUpdate = jest.fn();
    let document: Y.Doc | null = null;
    render(
      <CodeEditor
        {...props}
        value="template"
        language="html"
        isWebSocket
        joinedCode=""
        allowLegacyCodeSeed
        collaborativeCodeSeed="template"
        canInitializeCollaborativeCode={false}
        isCollaborativeStateReady
        onSendUpdate={onSendUpdate}
        onYDocReady={(value) => { document = value; }}
      />,
    );

    expect((document as Y.Doc).getText("codemirror").toString()).toBe("");
    expect(onSendUpdate).not.toHaveBeenCalled();
  });

  it("hands a local Yjs edit to the durable queue without debounce", () => {
    const onSendUpdate = jest.fn();
    let document: Y.Doc | null = null;
    render(
      <CodeEditor
        {...props}
        language="py"
        isWebSocket
        onSendUpdate={onSendUpdate}
        onYDocReady={(value) => { document = value; }}
      />,
    );

    expect(document).not.toBeNull();
    (document as Y.Doc).getText("codemirror").insert(0, "x");
    expect(onSendUpdate).toHaveBeenCalledTimes(1);
  });

  it("does not let a delayed legacy snapshot overwrite restored offline code", () => {
    let document: Y.Doc | null = null;
    const { rerender } = render(
      <CodeEditor
        {...props}
        language="py"
        isWebSocket
        joinedCode="server seed"
        onYDocReady={(value) => { document = value; }}
      />,
    );

    const ytext = (document as Y.Doc).getText("codemirror");
    ytext.insert(ytext.length, " + offline edit");
    rerender(
      <CodeEditor
        {...props}
        language="py"
        isWebSocket
        joinedCode="late stale snapshot"
        onYDocReady={(value) => { document = value; }}
      />,
    );

    expect(ytext.toString()).toBe("server seed + offline edit");
  });

  it("does not resurrect legacy code after an offline deletion", () => {
    let document: Y.Doc | null = null;
    const { rerender } = render(
      <CodeEditor
        {...props}
        language="py"
        isWebSocket
        joinedCode="code deleted offline"
        allowLegacyCodeSeed
        onYDocReady={(value) => { document = value; }}
      />,
    );
    const ytext = (document as Y.Doc).getText("codemirror");
    ytext.delete(0, ytext.length);
    expect(ytext.toString()).toBe("");

    rerender(
      <CodeEditor
        {...props}
        language="py"
        isWebSocket
        joinedCode="stale server code"
        allowLegacyCodeSeed
        onYDocReady={(value) => { document = value; }}
      />,
    );
    expect(ytext.toString()).toBe("");
  });
});

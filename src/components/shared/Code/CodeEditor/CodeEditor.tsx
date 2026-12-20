import { localDraft, remoteDrafts } from "./typingDiagnostics";
import "./CodeFileActions.css";
import EditorSearch, {toolsSlot, baseTools} from "./EditorSearch";
import {formats,isDocument,runtimes} from "./editorLanguage";
import { editorLanguage } from "./editorLanguage";
import { roomFocusLineField } from "../IDE/useRoomFocus";
import { missingWrapperInsertions } from "../../../../utils/pasteTaskWrappers";
import {
  cursorCharLeft,
  cursorCharRight,
  cursorLineDown,
  cursorLineUp,
  defaultKeymap,
  indentWithTab,
  insertNewlineAndIndent,
} from "@codemirror/commands";
import { finishCompletion } from "./completionKeys";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  foldGutter,
  foldKeymap,
  getIndentUnit,
  indentRange,
  indentString,
  indentUnit,
} from "@codemirror/language";
import { Compartment, EditorState, StateEffect, StateField, Transaction } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  Decoration,
  DecorationSet,
  EditorView,
  keymap,
  lineNumbers,
  scrollPastEnd,
  WidgetType,
} from "@codemirror/view";
import { Select, SelectItem } from "@heroui/react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import useYDocFromUpdates, {
  REMOTE_WEBSOCKET_ORIGIN,
} from "../../../../hooks/useYDocFromUpdates";
import { api } from "../../../../services/api";
import type { SqliteWorkspace } from "../../../../services/sqliteWorkspace";
import { Language } from "../../../../types/task";
import { postToParent, resolveParentOrigin } from "../../../../utils/parentMessaging";
import {
  CODE_FILE_ACCEPT,
  getLanguageFromFileName,
  mergeImportedCode,
  normalizeImportedCode,
} from "./CodeEditor.utils";

import { lightEditorTheme } from "./lightEditorTheme";

interface IProps {
  standalone?:boolean;
  starterCursor?: number;
  issue?:import("./diagnostics").Issue;
  scope?:string;
  lightTheme?: boolean;
  onToggleTheme?: () => void;
  value: string;
  onChange: (value: string) => void;
  language?: string;
  codeBefore?: string;
  codeAfter?: string;
  readOnly?: boolean;
  sqliteWorkspace?: SqliteWorkspace;
  setCurrentCode: (val: string) => void;
  sendSelection?: (selectionData: {
    editing?: boolean;
    line?: number;
    column?: number;
    selectionStart?: { line: number; column: number };
    selectionEnd?: { line: number; column: number };
    selectedText?: string;
    clearSelection?: boolean;
  }) => void;
  selections?: Map<
    string,
    {
      editing?: boolean;
      line?: number;
      column?: number;
      username?: string;
      selectionStart?: { line: number; column: number };
      selectionEnd?: { line: number; column: number };
      selectedText?: string;
      userColor: string;
    }
  >;
  onSendUpdate?: (update: Uint8Array) => void;
  onYDocReady?: (doc: Y.Doc | null) => void;
  allowLegacyCodeSeed?: boolean;
  collaborativeCodeSeed?: string;
  canInitializeCollaborativeCode?: boolean;
  ensureCollaborativeWrappers?: boolean;
  isCollaborativeStateReady?: boolean;
  updatesFromProps?: unknown[];
  joinedCode?: string;
  activeTypers?: Set<string>;
  myTelegramId?: string;
  disabled: boolean;
  handleLanguageChange: (language: Language) => void;
  languageLocked?: boolean;
  fileName?: string;
  isTeacher?: boolean;
  isWebSocket: boolean;
}

const replaceSelectionsEffect = StateEffect.define<DecorationSet>();
const MAX_IMPORT_FILE_SIZE_BYTES = 2 * 1024 * 1024;
const fileExtensionByLanguage: Record<string, string> = {
  [Language.BASH]: "sh",
  [Language.CPP]: "cpp",
  [Language.HTML]: "html",
  [Language.JAVA]: "java",
  [Language.JS]: "js",
  [Language.PY]: "py",
  [Language.SQL]: "sql",
  [Language.DART]: "dart",
  [Language.DOCKERFILE]: "Dockerfile",
  rust:"rs", [Language.YAML]: "yaml",
};

const selectionHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    try {
      for (let e of tr.effects) {
        if (e.is(replaceSelectionsEffect)) {
          return e.value;
        }
      }
      return decorations.map(tr.changes);
    } catch (e) {
      console.error(e);

      return decorations;
    }
  },
  provide: (f) => EditorView.decorations.from(f),
});


const indentGuidesField = StateField.define<DecorationSet>({
  create(state) {
    return createIndentGuides(state);
  },
  update(decorations, tr) {
    if (tr.docChanged) {
      return createIndentGuides(tr.state);
    }
    return decorations.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

class IndentGuideWidget extends WidgetType {
  constructor(private levels: number[], private tabSize: number) {
    super();
  }

  toDOM() {
    const container = document.createElement("span");
    container.className = "cm-indent-guide-container";
    container.style.display = "inline-block";
    container.style.position = "relative";
    container.style.height = "1.6em";
    container.style.width = "0";
    container.style.verticalAlign = "top";
    container.style.pointerEvents = "none";
    container.style.zIndex = "0";
    container.style.marginRight = "0";
    
    this.levels.forEach((level) => {
      const line = document.createElement("span");
      line.className = "cm-indent-guide";
      line.style.position = "absolute";
      line.style.left = `${level * this.tabSize * 8.4}px`;
      line.style.top = "0";
      line.style.height = "1.6em";
      line.style.width = "1px";
      line.style.backgroundColor = "rgba(255, 255, 255, 0.06)";
      container.appendChild(line);
    });
    
    return container;
  }

  ignoreEvent() {
    return true;
  }
}

function createIndentGuides(state: EditorState): DecorationSet {
  const decorations: any[] = [];
  const doc = state.doc;
  const tabSize = state.tabSize;
  const maxIndentLevel = 30;

  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const lineText = line.text;

    let indentCount = 0;
    for (let j = 0; j < lineText.length; j++) {
      if (lineText[j] === " ") {
        indentCount++;
      } else if (lineText[j] === "\t") {
        indentCount += tabSize;
      } else {
        break;
      }
    }

    const indentLevel = Math.floor(indentCount / tabSize);
    
    const levels: number[] = [0];
    for (let level = 1; level < Math.min(indentLevel, maxIndentLevel + 1); level++) {
      levels.push(level);
    }
    
    if (levels.length > 0) {
      const guideDecoration = Decoration.widget({
        widget: new IndentGuideWidget(levels, tabSize),
        side: -1,
        block: false,
      });

      decorations.push(guideDecoration.range(line.from));
    }
  }

  return Decoration.set(decorations);
}

const CodeEditor: React.FC<IProps> = React.memo(
  ({
    standalone, starterCursor, issue, scope, lightTheme = false,
    onToggleTheme,
    value,
    onChange,
    language = "javascript",
    codeBefore = "",
    codeAfter = "",
    readOnly = false,
    sendSelection,
    selections,
    onSendUpdate,
    onYDocReady,
    allowLegacyCodeSeed = true,
    collaborativeCodeSeed,
    canInitializeCollaborativeCode = false,
    ensureCollaborativeWrappers = false,
    isCollaborativeStateReady = false,
    updatesFromProps,
    joinedCode,
    disabled,
    handleLanguageChange,
    languageLocked = false,
    fileName,
    isTeacher,
    setCurrentCode,
    sqliteWorkspace,
    isWebSocket,
    myTelegramId,
  }) => {
    const editor = useRef<EditorView>();
    const [activeView,setActiveView]=useState<EditorView>();
    const [themeCompartment] = useState(() => new Compartment());
    const lightThemeRef = useRef(lightTheme);
    const editorContainer = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const fileExtension = fileExtensionByLanguage[language] || language;
    const [exportingSqlite, setExportingSqlite] = useState(false);
    const prevValue = useRef(value);
    const lastLanguageRef = useRef<string>(language);

    useEffect(() => sqliteWorkspace?.registerSelection(() => {
      const state = editor.current?.state;
      if (!state) return "";
      return state.sliceDoc(state.selection.main.from, state.selection.main.to);
    }), [sqliteWorkspace]);

    useEffect(() => {
      const parentOrigin = resolveParentOrigin();
      const handleAssistantCodeRequest = (event: MessageEvent) => {
        const payload = event.data;
        const taskId = new URLSearchParams(window.location.search).get("task_id") || "";
        if (!parentOrigin || event.origin !== parentOrigin || event.source !== window.parent
            || !payload || typeof payload !== "object" || Array.isArray(payload)
            || Object.keys(payload).length !== 5
            || !["type", "version", "requestId", "taskId", "revision"].every((key) => Object.prototype.hasOwnProperty.call(payload, key))
            || payload.type !== "innoprog:get-editor-code" || payload.version !== 1
            || typeof payload.taskId !== "string" || !/^[1-9]\d{0,31}$/.test(payload.taskId)
            || payload.taskId !== taskId || typeof payload.requestId !== "string" || !payload.requestId
            || payload.requestId.length > 128 || typeof payload.revision !== "string"
            || !payload.revision || payload.revision.length > 128) return;
        const document = editor.current?.state.doc.toString();
        if (document === undefined || document.length < codeBefore.length + codeAfter.length
            || !document.startsWith(codeBefore) || !document.endsWith(codeAfter)) return;
        // Share the same editable slice that is submitted for grading.
        const code = document.slice(codeBefore.length, document.length - codeAfter.length);
        postToParent({ source: "innoprog-ide", type: "innoprog:editor-code-ready", version: 1, requestId: payload.requestId, taskId, revision: payload.revision, ...(code.length > 30000 ? { error: "code_too_large" } : { code }) });
      };
      window.addEventListener("message", handleAssistantCodeRequest);
      return () => window.removeEventListener("message", handleAssistantCodeRequest);
    }, [codeBefore, codeAfter]);

    const lastLocalEditTime = useRef<number>(0);
    const hadTextSelection = useRef<boolean>(false);
    const pendingCodeUpdateRef = useRef<Uint8Array | null>(null);
    const pendingSelectionRef = useRef<
      | {
          editing?: boolean;
          line?: number;
          column?: number;
          selectionStart?: { line: number; column: number };
          selectionEnd?: { line: number; column: number };
          selectedText?: string;
          clearSelection?: boolean;
        }
      | null
    >(null);
    const selectionTimeoutRef = useRef<number | null>(null);

    const onChangeRef = useRef(onChange);
    const sendSelectionRef = useRef(sendSelection);
    const onSendUpdateRef = useRef(onSendUpdate);
    const isWebSocketRef = useRef(isWebSocket);
    const isRemoteUpdate = useRef<boolean>(false);

    onChangeRef.current = onChange;
    sendSelectionRef.current = sendSelection;
    onSendUpdateRef.current = onSendUpdate;
    isWebSocketRef.current = isWebSocket;

    const ydoc = useYDocFromUpdates({
      updates: updatesFromProps,
      isRemoteUpdate,
    });
    const awareness = useMemo(() => new Awareness(ydoc), [ydoc]);
    const syncDelayMs = 220;

    useEffect(() => {
      onYDocReady?.(ydoc);
      return () => onYDocReady?.(null);
    }, [onYDocReady, ydoc]);

    const [missingSharedBounds, setMissingSharedBounds] = useState({ before: false, after: false });
    useEffect(() => {
      const text = ydoc.getText("codemirror");
      const observe = () => {
        const source = text.toString();
        const active = Boolean(ensureCollaborativeWrappers && isWebSocket);
        setMissingSharedBounds({ before: active && Boolean(codeBefore) && !source.startsWith(codeBefore),
          after: active && Boolean(codeAfter) && !source.endsWith(codeAfter) });
      };
      observe(); text.observe(observe);
      return () => text.unobserve(observe);
    }, [ydoc, ensureCollaborativeWrappers, isWebSocket, codeBefore, codeAfter]);

    const effectiveReadOnly = useMemo(
      () => disabled || readOnly,
      [readOnly, disabled]
    );

    const flushPendingCodeUpdate = useCallback(() => {
      if (!pendingCodeUpdateRef.current || !onSendUpdateRef.current) {
        pendingCodeUpdateRef.current = null;
        return;
      }

      onSendUpdateRef.current(pendingCodeUpdateRef.current);
      pendingCodeUpdateRef.current = null;
    }, []);

    const scheduleCodeUpdateSend = useCallback(
      (update: Uint8Array) => {
        if (!isWebSocketRef.current || !onSendUpdateRef.current) {
          return;
        }

        pendingCodeUpdateRef.current = pendingCodeUpdateRef.current
          ? Y.mergeUpdates([pendingCodeUpdateRef.current, update])
          : update;

        // Hand the update to the durable queue in the same input turn. Waiting
        // for the UI debounce allowed a reload to lose the final keystrokes.
        flushPendingCodeUpdate();
      },
      [flushPendingCodeUpdate]
    );

    useEffect(() => {
      const handleYDocUpdate = (update: Uint8Array, origin: unknown) => {
        if (
          isRemoteUpdate.current ||
          origin === REMOTE_WEBSOCKET_ORIGIN
        ) {
          return;
        }

        scheduleCodeUpdateSend(update);
      };

      ydoc.on("update", handleYDocUpdate);

      return () => {
        ydoc.off("update", handleYDocUpdate);
      };
    }, [ydoc, scheduleCodeUpdateSend]);

    useEffect(() => {
      if (!isWebSocketRef.current) {
        return;
      }

      if (typeof joinedCode !== "string") {
        return;
      }

      if (!allowLegacyCodeSeed) {
        return;
      }

      const hasReadonlyBounds =
        joinedCode.startsWith(codeBefore) && joinedCode.endsWith(codeAfter);
      const fullCode = hasReadonlyBounds
        ? joinedCode
        : `${codeBefore}${joinedCode}${codeAfter}`;
      const ytext = ydoc.getText("codemirror");

      const hasYjsHistory = Y.encodeStateVector(ydoc).byteLength > 1;
      if (ytext.toString() === fullCode || ytext.length > 0 || hasYjsHistory) {
        return;
      }

      ydoc.transact(() => {
        ytext.insert(0, fullCode);
      }, REMOTE_WEBSOCKET_ORIGIN);

      if (fullCode.startsWith(codeBefore) && fullCode.endsWith(codeAfter)) {
        const editableCode = fullCode.slice(
          codeBefore.length,
          fullCode.length - codeAfter.length
        );
        prevValue.current = editableCode;
        onChangeRef.current(editableCode);
      }

      setCurrentCode(fullCode);
    }, [
      allowLegacyCodeSeed,
      joinedCode,
      codeBefore,
      codeAfter,
      ydoc,
      setCurrentCode,
    ]);

    useEffect(() => {
      if (
        !isWebSocketRef.current ||
        !allowLegacyCodeSeed ||
        !isCollaborativeStateReady ||
        !canInitializeCollaborativeCode ||
        !collaborativeCodeSeed
      ) {
        return;
      }

      const ytext = ydoc.getText("codemirror");
      if (ytext.length > 0) {
        return;
      }

      // Only the server-designated room teacher reaches this branch. Having a
      // single initializer prevents concurrent empty clients from duplicating
      // the template when their Yjs updates merge.
      ydoc.transact(() => {
        if (ytext.length === 0) {
          ytext.insert(0, collaborativeCodeSeed);
        }
      });
    }, [
      allowLegacyCodeSeed,
      canInitializeCollaborativeCode,
      collaborativeCodeSeed,
      isCollaborativeStateReady,
      ydoc,
    ]);

    useEffect(() => {
      if (!ensureCollaborativeWrappers || !isWebSocketRef.current ||
          !isCollaborativeStateReady || !canInitializeCollaborativeCode) return;
      const ytext = ydoc.getText("codemirror");
      // Only the server-designated teacher migrates an existing single-test
      // document. Insertions preserve learner characters and concurrent edits.
      ydoc.transact(() => {
        for (const insertion of missingWrapperInsertions(ytext.toString(), codeBefore, codeAfter)) {
          ytext.insert(insertion.index, insertion.text);
        }
      }, "public-paste-wrapper-migration");
    }, [ensureCollaborativeWrappers, isCollaborativeStateReady,
        canInitializeCollaborativeCode, codeBefore, codeAfter, updatesFromProps, ydoc]);

    const flushPendingSelection = () => {
      if (!pendingSelectionRef.current) return;
      sendSelectionRef.current?.(pendingSelectionRef.current);
      pendingSelectionRef.current = null;
    };

    const scheduleSelectionSend = (
      selectionData: {
        editing?: boolean;
        line?: number;
        column?: number;
        selectionStart?: { line: number; column: number };
        selectionEnd?: { line: number; column: number };
        selectedText?: string;
        clearSelection?: boolean;
      },
      immediate: boolean = false
    ) => {
      pendingSelectionRef.current = selectionData;

      if (immediate) {
        if (selectionTimeoutRef.current !== null) {
          window.clearTimeout(selectionTimeoutRef.current);
          selectionTimeoutRef.current = null;
        }
        flushPendingSelection();
        return;
      }

      if (selectionTimeoutRef.current !== null) {
        return;
      }

      selectionTimeoutRef.current = window.setTimeout(() => {
        selectionTimeoutRef.current = null;
        flushPendingSelection();
      }, syncDelayMs);
    };

    useEffect(() => {
      return () => {
        flushPendingCodeUpdate();
        if (selectionTimeoutRef.current !== null) {
          window.clearTimeout(selectionTimeoutRef.current);
          selectionTimeoutRef.current = null;
        }
      };
    }, [flushPendingCodeUpdate, syncDelayMs]);

    useEffect(() => {
      if (!editor.current) return;

      const decorations: any[] = [];
      const writing: number[] = [];
      const doc = editor.current.state.doc;

      if (selections && selections.size > 0) {
        selections.forEach((selectionData, telegramId) => {
          // Не показываем курсор для самого себя
          if (telegramId === myTelegramId) {
            return;
          }
          if (selectionData.editing && selectionData.line) writing.push(selectionData.line);
          try {
            if (
              selectionData.selectionStart &&
              selectionData.selectionEnd &&
              selectionData.selectedText
            ) {
              if (
                selectionData.selectionStart.line <= doc.lines &&
                selectionData.selectionEnd.line <= doc.lines
              ) {
                const startLineInfo = doc.line(
                  selectionData.selectionStart.line
                );
                const endLineInfo = doc.line(selectionData.selectionEnd.line);

                const from =
                  startLineInfo.from + selectionData.selectionStart.column;
                const to = endLineInfo.from + selectionData.selectionEnd.column;

                const selectionDecoration = Decoration.mark({
                  class: "cm-user-text-selection",
                  attributes: {
                    style: `
                    background-color: ${selectionData.userColor}40 !important;
                    border-bottom: 2px solid ${selectionData.userColor} !important;
                  `,
                    title: `Selected by ${
                      selectionData.username || telegramId
                    }: "${selectionData.selectedText}"`,
                  },
                });

                decorations.push(selectionDecoration.range(from, to));
              }
            } else if (
              selectionData.line &&
              typeof selectionData.column === "number"
            ) {
              if (selectionData.line > 0 && selectionData.line <= doc.lines) {
                try {
                  const lineInfo = doc.line(selectionData.line);
                  const maxColumn = lineInfo.length;
                  const validColumn = Math.max(0, Math.min(selectionData.column, maxColumn));
                  const position = lineInfo.from + validColumn;

                  if (position >= 0 && position <= doc.length) {
                    const cursorDecoration = Decoration.widget({
                      widget: new (class extends WidgetType {
                        private hideTimer: number | null = null;

                        toDOM() {
                          const wrapper = document.createElement("span");
                          wrapper.style.position = "relative";
                          wrapper.style.cursor = "pointer";

                          const cursor = document.createElement("span");
                          cursor.style.borderLeft = `2px solid ${selectionData.userColor}`;
                          cursor.style.marginLeft = "-1px";
                          cursor.style.marginBottom = "-5px";
                          cursor.style.height = "1.2em";
                          cursor.style.display = "inline-block";
                          cursor.style.animation = "blink 1s step-end infinite";

                          const label = document.createElement("span");
                          label.textContent = selectionData.username || (/^i\d+$/.test(telegramId) ? "Гость" : telegramId);
                          label.style.position = "absolute";
                          label.style.top = "-1.5em";
                          label.style.left = "0";
                          label.style.background = selectionData.userColor;
                          label.style.color = "white";
                          label.style.fontSize = "0.7em";
                          label.style.padding = "2px 4px";
                          label.style.borderRadius = "3px";
                          label.style.whiteSpace = "nowrap";
                          label.style.zIndex = "1000";
                          label.style.pointerEvents = "none";
                          label.style.userSelect = "none";
                          label.style.setProperty("-webkit-user-select", "none");
                          label.style.setProperty("-moz-user-select", "none");
                          label.style.setProperty("-ms-user-select", "none");
                          label.style.opacity = "0";
                          label.style.transition = "opacity 0.2s ease-in-out";
                          label.style.pointerEvents = "none";

                          const showLabel = () => {
                            if (this.hideTimer) {
                              clearTimeout(this.hideTimer);
                              this.hideTimer = null;
                            }
                            label.style.opacity = "1";
                          };

                          const hideLabel = () => {
                            if (this.hideTimer) {
                              clearTimeout(this.hideTimer);
                            }
                            this.hideTimer = window.setTimeout(() => {
                              label.style.opacity = "0";
                              this.hideTimer = null;
                            }, 3000);
                          };

                          wrapper.addEventListener("mouseenter", showLabel);
                          wrapper.addEventListener("mouseleave", hideLabel);

                          wrapper.appendChild(cursor);
                          wrapper.appendChild(label);

                          return wrapper;
                        }

                        destroy(dom: HTMLElement) {
                          if (this.hideTimer) {
                            clearTimeout(this.hideTimer);
                            this.hideTimer = null;
                          }
                          super.destroy(dom);
                        }
                      })(),
                      side: -1,
                    }).range(position);

                    decorations.push(cursorDecoration);
                  }
                } catch (error) {
                  console.error("Error creating cursor decoration:", error);
                }
              }
            }
          } catch (error) {
            console.error("Error processing selection for", telegramId, error);
          }
        });
      }

      // обновляем редактор
      const decoSet = Decoration.set(decorations, true);
      editor.current.dispatch({
        effects: [replaceSelectionsEffect.of(decoSet), remoteDrafts.of(writing)],
      });
    }, [editor, selections, myTelegramId]);

    useEffect(() => {
      if (!editorContainer.current) return;

      const languageSupport = editorLanguage(language);
      const languageCompartment = new Compartment();

      const isLanguageChange = lastLanguageRef.current !== language;
      lastLanguageRef.current = language;

      let initialDoc = `${codeBefore}${value}${codeAfter}`;
      const ytext = ydoc?.getText("codemirror");
      const ydocContent = ytext ? ytext.toString() : "";

      if (ydocContent.trim()) {
        initialDoc = ydocContent;
        if (initialDoc.startsWith(codeBefore) && initialDoc.endsWith(codeAfter)) {
          const userCode = initialDoc.slice(
            codeBefore.length,
            initialDoc.length - codeAfter.length
          );
          prevValue.current = userCode;
        }
      } else if (isLanguageChange && editor.current) {
        const currentDoc = editor.current.state.doc.toString();
        if (currentDoc && currentDoc.trim()) {
          initialDoc = currentDoc;
          if (initialDoc.startsWith(codeBefore) && initialDoc.endsWith(codeAfter)) {
            const userCode = initialDoc.slice(
              codeBefore.length,
              initialDoc.length - codeAfter.length
            );
            prevValue.current = userCode;
          }
        }
      }

      const ua = navigator.userAgent.toLowerCase();
      const isIOS =
        /iphone|ipad|ipod/.test(ua) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const isTouchEditor = isIOS || window.matchMedia?.("(pointer: coarse)").matches;

      const handleEditorEnter = (view: EditorView) => {
        // iOS beforeinput can bypass the completion keymap. Never replace
        // a selected placeholder with a newline while a snippet is active.
        if (isIOS && finishCompletion(view)) return true;

        const { state, dispatch } = view;
        const selection = state.selection.main;

        if (state.selection.ranges.length > 1 || !selection.empty) {
          return false;
        }

        const line = state.doc.lineAt(selection.head);
        const cursorPos = selection.head - line.from;
        const beforeCursor = line.text.slice(0, cursorPos);
        const afterCursor = line.text.slice(cursorPos);
        const trimmedBefore = beforeCursor.trim();
        const trimmedAfter = afterCursor.trim();

        if (!trimmedBefore.endsWith("{") || !trimmedAfter.startsWith("}")) {
          return false;
        }

        const braceIndex = afterCursor.indexOf("}");
        if (braceIndex < 0) {
          return false;
        }

        const indentMatch = beforeCursor.match(/^(\s*)/);
        const currentIndent = indentMatch ? indentMatch[1] : "";
        const innerIndent = currentIndent + indentString(view.state, getIndentUnit(view.state));
        const insertPos = selection.head;
        const newline = "\n" + innerIndent;
        const newCursorPos = insertPos + newline.length;
        const insertText = newline + "\n" + currentIndent + "}";

        dispatch({
          changes: [
            {
              from: insertPos + braceIndex,
              to: insertPos + braceIndex + 1,
              insert: "",
            },
            {
              from: insertPos,
              insert: insertText,
            },
          ],
          userEvent: "input",
          selection: { anchor: newCursorPos, head: newCursorPos },
        });

        return true;
      };

      const iosEnterHandler = isIOS
        ? EditorView.domEventHandlers({
            beforeinput: (event, view) => {
              const inputEvent = event as InputEvent;
              if (
                inputEvent.inputType !== "insertParagraph" &&
                inputEvent.inputType !== "insertLineBreak"
              ) {
                return false;
              }

              if (handleEditorEnter(view)) {
                event.preventDefault();
                return true;
              }

              const handled = insertNewlineAndIndent(view);
              if (handled) {
                event.preventDefault();
              }
              return handled;
            },
          })
        : [];
      const iosKeydownHandler = isIOS
        ? EditorView.domEventHandlers({
            keydown: (event, view) => {
              const keyCode = (event as KeyboardEvent).keyCode;
              const key = event.key;

              if (key === "Enter" || keyCode === 13) {
                if (handleEditorEnter(view) || insertNewlineAndIndent(view)) {
                  event.preventDefault();
                  return true;
                }
                return false;
              }

              if (key === "ArrowLeft" || keyCode === 37) {
                const handled = cursorCharLeft(view);
                if (handled) {
                  event.preventDefault();
                }
                return handled;
              }

              if (key === "ArrowRight" || keyCode === 39) {
                const handled = cursorCharRight(view);
                if (handled) {
                  event.preventDefault();
                }
                return handled;
              }

              if (key === "ArrowUp" || keyCode === 38) {
                const handled = cursorLineUp(view);
                if (handled) {
                  event.preventDefault();
                }
                return handled;
              }

              if (key === "ArrowDown" || keyCode === 40) {
                const handled = cursorLineDown(view);
                if (handled) {
                  event.preventDefault();
                }
                return handled;
              }

              return false;
            },
          })
        : [];

      const formatCode = (view: EditorView) => {
        const state = view.state;
        const docLength = state.doc.length;
        const editableFrom = Math.min(codeBefore.length, docLength);
        const editableTo = Math.max(editableFrom, docLength - codeAfter.length);
        const hasExpectedBounds =
          state.doc.sliceString(0, editableFrom) === codeBefore &&
          state.doc.sliceString(editableTo, docLength) === codeAfter;
        const from = hasExpectedBounds ? editableFrom : 0;
        const to = hasExpectedBounds ? editableTo : docLength;
        const changes = indentRange(state, from, to);

        if (!changes.empty) {
          view.dispatch({
            changes,
            userEvent: "input",
          });
        }

        return true;
      };

      const wrapSelectionWithQuotes = (
        view: EditorView,
        quote: '"' | "'" | "`"
      ) => {
        const { state } = view;
        const selection = state.selection.main;

        if (state.selection.ranges.length > 1 || selection.empty) {
          return false;
        }

        const docLength = state.doc.length;
        const editableFrom = Math.min(codeBefore.length, docLength);
        const editableTo = Math.max(editableFrom, docLength - codeAfter.length);

        if (selection.from < editableFrom || selection.to > editableTo) {
          return false;
        }

        const selectedText = state.doc.sliceString(selection.from, selection.to);

        view.dispatch({
          changes: {
            from: selection.from,
            to: selection.to,
            insert: `${quote}${selectedText}${quote}`,
          },
          selection: {
            anchor: selection.from + 1,
            head: selection.to + 1,
          },
          userEvent: "input",
        });

        return true;
      };

      const quoteWrapHandler = EditorView.domEventHandlers({
        keydown: (event, view) => {
          const quote = event.key;

          if (quote !== '"' && quote !== "'" && quote !== "`") {
            return false;
          }

          if (!wrapSelectionWithQuotes(view, quote)) {
            return false;
          }

          event.preventDefault();
          return true;
        },
      });

      // In an individual task, protected wrappers can appear before the saved
      // answer. Yjs must start from the same document as CodeMirror or the
      // replacement of those wrappers will address missing Y.Text positions.
      if (!isWebSocketRef.current && ytext && !ytext.length && initialDoc) {
        ytext.insert(0, initialDoc);
      }

      const state = EditorState.create({
        doc: initialDoc,
        selection: starterCursor !== undefined && initialDoc === value
          ? { anchor: starterCursor } : undefined,
        extensions: [
          EditorState.transactionFilter.of((transaction) => {
            if (!transaction.isUserEvent("input.paste") || !transaction.docChanged) return transaction;
            const doc = transaction.newDoc;
            const end = codeAfter && doc.sliceString(Math.max(0, doc.length - codeAfter.length)) === codeAfter
              ? doc.length - codeAfter.length : doc.length;
            // Keep the newline in the same paste and undo step, before any fixed suffix.
            if (!end || doc.sliceString(end - 1, end) === "\n") return transaction;
            let pastedAtEnd = false;
            transaction.changes.iterChanges((_from, _to, from, to) => {
              if (from < to && to === end) pastedAtEnd = true;
            });
            return pastedAtEnd
              ? [transaction, { sequential: true, changes: { from: end, insert: "\n" } }]
              : transaction;
          }),
          EditorState.transactionFilter.of((transaction) => {
            if ((!codeBefore && !codeAfter) ||
                !transaction.docChanged || !transaction.annotation(Transaction.userEvent)) return transaction;
            // Only already present template blocks are protected. Unannotated
            // Yjs reconciliation and template migration must still pass.
            const doc = transaction.startState.doc;
            const start = codeBefore && doc.sliceString(0,codeBefore.length) === codeBefore ? codeBefore.length : 0;
            const end = codeAfter && doc.sliceString(Math.max(0,doc.length-codeAfter.length)) === codeAfter ? doc.length-codeAfter.length : doc.length;
            let blocked = false;
            const editable: {from:number;to:number;insert:string}[] = [];
            transaction.changes.iterChanges((from,to,_a,_b,insert)=>{
              if(from<start || to>end) blocked=true;
              else if(transaction.isUserEvent("input.replace.all")) editable.push({from,to,insert:insert.toString()});
            });
            if (!blocked) return transaction;
            return editable.length ? {changes:editable,userEvent:"input.replace.all"} : [];
          }),
          yCollab(ydoc.getText("codemirror"), awareness),
          languageCompartment.of(languageSupport instanceof Promise ? [] : languageSupport),
          themeCompartment.of(lightThemeRef.current ? lightEditorTheme : oneDark),
          baseTools, toolsSlot.of([]), closeBrackets(),
          indentGuidesField,
          keymap.of([
            ...yUndoManagerKeymap,
            {
              key: "Mod-Alt-l",
              preventDefault: true,
              run: formatCode,
            },
            {
              key: "Enter",
              run: (view) => handleEditorEnter(view),
            },
            ...defaultKeymap,
            ...closeBracketsKeymap,
            ...foldKeymap,
            indentWithTab,
          ]),
          quoteWrapHandler,
          iosEnterHandler,
          iosKeydownHandler,
          selectionHighlightField,
          roomFocusLineField,
          lineNumbers(),
          foldGutter(),
          // Touch scrolling should stop at the last line instead of a blank viewport.
          isTouchEditor ? [] : scrollPastEnd(),
          EditorState.tabSize.of(4),
          indentUnit.of("    "),
          EditorView.updateListener.of((update) => {
            const hasUserEdit = update.transactions.some(
              (transaction) =>
                transaction.docChanged &&
                (transaction.isUserEvent("input") ||
                  transaction.isUserEvent("delete") ||
                  transaction.isUserEvent("undo") ||
                  transaction.isUserEvent("redo"))
            );
            const hasUserSelectionChange = update.transactions.some(
              (transaction) => transaction.isUserEvent("select")
            );
            const hasLocalInteraction =
              !isRemoteUpdate.current &&
              (hasUserEdit || hasUserSelectionChange || update.docChanged);

            if (update.focusChanged && !update.view.hasFocus) {
              scheduleSelectionSend({ clearSelection: true }, true);
            }

            if (update.docChanged) {
              try {
                const bracketPairs: { [key: string]: string } = {
                  "{": "}",
                  "[": "]",
                  "(": ")",
                  "<": ">",
                  '"': '"',
                  "'": "'",
                  "`": "`",
                };

                for (const tr of update.transactions) {
                  if (tr.isUserEvent("delete.backward") || tr.isUserEvent("delete.forward")) {
                    tr.changes.iterChanges((fromA, toA, fromB, toB) => {
                      if (toA - fromA === 1 && fromB === toB) {
                        const deletedChar = update.startState.doc.sliceString(fromA, toA);
                        
                        if (bracketPairs[deletedChar]) {
                          const closingBracket = bracketPairs[deletedChar];
                          const oldDoc = update.startState.doc;
                          const newDoc = update.state.doc;
                          
                          if (fromA + 1 < oldDoc.length) {
                            const afterDeleted = oldDoc.sliceString(fromA + 1);
                            const closingPos = afterDeleted.indexOf(closingBracket);
                            
                            if (closingPos >= 0) {
                              const betweenText = afterDeleted.slice(0, closingPos);
                              
                              if (betweenText.trim().length === 0) {
                                const actualClosingPos = fromA + 1 + closingPos;
                                const mappedPos = tr.changes.mapPos(actualClosingPos, -1);
                                
                                if (mappedPos >= 0 && mappedPos < newDoc.length) {
                                  const nextChar = newDoc.sliceString(mappedPos, mappedPos + 1);
                                  if (nextChar === closingBracket) {
                                    setTimeout(() => {
                                      if (editor.current?.state.doc === newDoc) {
                                        editor.current.dispatch({
                                          userEvent:"delete",
                                          changes: {
                                            from: mappedPos,
                                            to: mappedPos + 1,
                                            insert: "",
                                          },
                                        });
                                      }
                                    }, 0);
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    });
                  }
                }

                 const newValue = update.state.doc.toString();

                if (isWebSocketRef.current) {
                  setCurrentCode(newValue);
                }

                const hasExpectedBounds =
                  newValue.startsWith(codeBefore) &&
                  newValue.endsWith(codeAfter);

                if (!isWebSocketRef.current && !hasExpectedBounds && hasUserEdit) {
                  const fallbackContent = `${codeBefore}${prevValue.current}${codeAfter}`;
                  const minEditablePosition = codeBefore.length;
                  const maxEditablePosition = Math.max(
                    minEditablePosition,
                    fallbackContent.length - codeAfter.length
                  );
                  const preservedCursorPos = Math.max(
                    minEditablePosition,
                    Math.min(update.state.selection.main.head, maxEditablePosition)
                  );

                  editor.current?.dispatch({
                    changes: {
                      from: 0,
                      to: newValue.length,
                      insert: fallbackContent,
                    },
                    selection: { anchor: preservedCursorPos, head: preservedCursorPos },
                  });
                  return;
                }

                if (!hasExpectedBounds) {
                  if (ensureCollaborativeWrappers && isWebSocketRef.current) {
                    // A learner can edit a restored document before its teacher
                    // joins. Keep submission current; missing fixed blocks are
                    // displayed separately until the single-owner migration.
                    const from = newValue.startsWith(codeBefore) ? codeBefore.length : 0;
                    const to = newValue.endsWith(codeAfter) ? newValue.length - codeAfter.length : newValue.length;
                    const editable = newValue.slice(from, to);
                    prevValue.current = editable;
                    onChangeRef.current(editable);
                  }
                  return;
                }

                const userCode = newValue.slice(
                  codeBefore.length,
                  newValue.length - codeAfter.length
                );

                if (userCode !== prevValue.current) {
                  prevValue.current = userCode;
                  lastLocalEditTime.current = Date.now();
                  onChangeRef.current(userCode);
                }
              } catch (error) {
                console.error("Error in editor update:", error);
              }
            }

            // === 2. Обновление курсора / выделения ===
            if ((update.selectionSet || hasUserEdit) && sendSelectionRef.current) {
              if (!update.view.hasFocus) {
                return;
              }

              if (!hasLocalInteraction) {
                return;
              }

              try {
                const selection = update.state.selection.main;
                const doc = update.state.doc;

                // === Выделение текста ===
                if (!selection.empty) {
                  const startLine = doc.lineAt(selection.from);
                  const endLine = doc.lineAt(selection.to);

                  // защита от выхода за границы
                  if (selection.from >= 0 && selection.to <= doc.length) {
                    const selectedText = doc.sliceString(
                      selection.from,
                      selection.to
                    );

                    scheduleSelectionSend({
                      selectionStart: {
                        line: startLine.number,
                        column: selection.from - startLine.from,
                      },
                      selectionEnd: {
                        line: endLine.number,
                        column: selection.to - endLine.from,
                      },
                      selectedText,
                    });
                    hadTextSelection.current = true;
                  }
                }

                // === Просто курсор ===
                else {
                  const line = doc.lineAt(selection.head);
                  const lineNumber = line.number;
                  const columnNumber = selection.head - line.from;

                  // если до этого было выделение → сбрасываем
                  const editing = localDraft(update.state);
                  const changed = editing !== localDraft(update.startState) ||
                    update.startState.doc.lineAt(update.startState.selection.main.head).number !== lineNumber;
                  scheduleSelectionSend({
                    line: lineNumber,
                    column: columnNumber,
                    editing,
                    ...(hadTextSelection.current ? { clearSelection: true } : {}),
                  }, changed);
                  hadTextSelection.current = false;
                }
              } catch (error) {
                console.error("Error sending selection:", error);
              }
            }
          }),

          EditorView.editable.of(!effectiveReadOnly),
          EditorState.readOnly.of(effectiveReadOnly),
          EditorView.theme({
            "&": {
              height: "100%",
              fontSize: "14px",
            },
            ".cm-scroller": {
              fontFamily: "Consolas, monospace",
              lineHeight: "1.6",
            },
            "&.cm-focused": {
              outline: "none",
            },
            ".cm-user-text-selection": {
              borderRadius: "2px",
              position: "relative",
              opacity: "0.8",
              fontWeight: "500",
            },
            ".cm-user-cursor-position": {
              position: "relative",
              display: "inline-block",
              animation: "pulse 1s infinite",
            },
            "@keyframes pulse": {
              "0%": { opacity: "1" },
              "50%": { opacity: "0.5" },
              "100%": { opacity: "1" },
            },
          }),
        ],
      });

      const view = new EditorView({
        state,
        parent: editorContainer.current,
      });

      editor.current = view; setActiveView(view);
      if (starterCursor !== undefined && !isTouchEditor && document.activeElement === document.body) {
        view.focus();
      }
      let disposed = false;
      if (languageSupport instanceof Promise) {
        void languageSupport.then(extension => {
          if (!disposed) view.dispatch({ effects: languageCompartment.reconfigure(extension) });
        }).catch(error => {
          if (!disposed) console.error("Failed to load editor language", error);
        });
      }
      const handleGlobalKeydown = (event: KeyboardEvent) => {
        if (!isIOS) return;
        if (!editor.current || !editor.current.hasFocus) return;
        if (event.defaultPrevented) return;
        const keyCode = event.keyCode;
        const key = event.key;

        if (key === "Enter" || keyCode === 13) {
          if (
            handleEditorEnter(editor.current) ||
            insertNewlineAndIndent(editor.current)
          ) {
            event.preventDefault();
          }
          return;
        }

        if (key === "ArrowLeft" || keyCode === 37) {
          if (cursorCharLeft(editor.current)) {
            event.preventDefault();
          }
          return;
        }

        if (key === "ArrowRight" || keyCode === 39) {
          if (cursorCharRight(editor.current)) {
            event.preventDefault();
          }
          return;
        }

        if (key === "ArrowUp" || keyCode === 38) {
          if (cursorLineUp(editor.current)) {
            event.preventDefault();
          }
          return;
        }

        if (key === "ArrowDown" || keyCode === 40) {
          if (cursorLineDown(editor.current)) {
            event.preventDefault();
          }
        }
      };

      window.addEventListener("keydown", handleGlobalKeydown);

      return () => {
        disposed = true;
        window.removeEventListener("keydown", handleGlobalKeydown);
        view.destroy();
      };
      // The editor is created only when its structural configuration changes.
      // Volatile values/callbacks are read through refs; adding them here would
      // destroy and recreate CodeMirror on every keystroke.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [language, effectiveReadOnly, codeBefore, codeAfter, ensureCollaborativeWrappers, ydoc, themeCompartment]);

    useEffect(() => {
      lightThemeRef.current = lightTheme;
      editor.current?.dispatch({
        effects: themeCompartment.reconfigure(lightTheme ? lightEditorTheme : oneDark),
      });
    }, [lightTheme, themeCompartment]);

    useEffect(() => {
      if (!editor.current) {
        return;
      }

      try {
        if (isWebSocketRef.current) {
          prevValue.current = value;
          return;
        }

        const selection = editor.current.state.selection;
        const cursorPos = selection.main.head;
        const relativeCursorPos = Math.max(
          codeBefore.length,
          Math.min(
            cursorPos,
            editor.current.state.doc.length - codeAfter.length
          )
        );

        const fullContent = `${codeBefore}${value}${codeAfter}`;

        if (editor.current.state.doc.toString() === fullContent) {
          prevValue.current = value;
          return;
        }

        const newCursorPos = Math.min(
          relativeCursorPos,
          fullContent.length - codeAfter.length
        );

        editor.current.dispatch({
          changes: {
            from: 0,
            to: editor.current.state.doc.length,
            insert: fullContent,
          },
          selection: { anchor: newCursorPos, head: newCursorPos },
        });
        prevValue.current = value;
      } catch (error) {
        console.error("Error updating editor content:", error);
      }
    }, [value, codeBefore, codeAfter]);

    const insertImportedCode = useCallback(
      (rawImportedCode: string, replace = false) => {
        const importedCode = normalizeImportedCode(rawImportedCode);

        if (!replace && !importedCode.trim()) {
          return;
        }

        const view = editor.current;
        const currentDoc =
          view?.state.doc.toString() || `${codeBefore}${value}${codeAfter}`;
        const docLength = currentDoc.length;
        const editableFrom = Math.min(codeBefore.length, docLength);
        const editableTo = Math.max(editableFrom, docLength - codeAfter.length);
        const hasExpectedBounds =
          currentDoc.startsWith(codeBefore) && currentDoc.endsWith(codeAfter);
        const currentEditableCode = hasExpectedBounds
          ? currentDoc.slice(editableFrom, editableTo)
          : value;
        const mergedCode = replace
          ? { code: importedCode, insertedFrom: 0 }
          : mergeImportedCode(starterCursor !== undefined && currentEditableCode === value ? "" : currentEditableCode, importedCode);
        const nextFullCode = `${codeBefore}${mergedCode.code}${codeAfter}`;
        const cursorPosition = codeBefore.length + mergedCode.insertedFrom;

        if (view) {
          if (hasExpectedBounds) {
            view.dispatch({
              changes: {
                from: editableFrom,
                to: editableTo,
                insert: mergedCode.code,
              },
              selection: {
                anchor: cursorPosition,
                head: cursorPosition,
              },
              userEvent: "input",
            });
          } else {
            view.dispatch({
              changes: {
                from: 0,
                to: docLength,
                insert: nextFullCode,
              },
              selection: {
                anchor: cursorPosition,
                head: cursorPosition,
              },
              userEvent: "input",
            });
          }
          view.focus();
          return;
        }

        prevValue.current = mergedCode.code;
        onChangeRef.current(mergedCode.code);
        setCurrentCode(nextFullCode);
      },
      [codeAfter, codeBefore, setCurrentCode, value, starterCursor]
    );

    const handleUploadClick = useCallback(() => {
      if (effectiveReadOnly) {
        return;
      }

      fileInputRef.current?.click();
    }, [effectiveReadOnly]);

    const handleCodeFileChange = useCallback(
      async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";

        if (!file) {
          return;
        }

        if (sqliteWorkspace && !languageLocked && /\.zip$/i.test(file.name)) {
          try {
            const source = await sqliteWorkspace.importArchive(file);
            if (language !== Language.SQL) handleLanguageChange(Language.SQL);
            insertImportedCode(source, true);
          } catch (error) {
            window.alert(error instanceof Error ? error.message : "Не удалось открыть архив SQLite.");
          }
          return;
        }

        if (file.size > MAX_IMPORT_FILE_SIZE_BYTES) {
          window.alert("Файл слишком большой. Загрузите файл до 2 МБ.");
          return;
        }

        try {
          const fileCode = await file.text();
          const fileLanguage = getLanguageFromFileName(file.name);

          if (
            fileLanguage &&
            fileLanguage !== language && (standalone || (!isDocument(fileLanguage) && (isWebSocket || !Object.hasOwn(runtimes,fileLanguage)))) &&
            (isWebSocket || isTeacher !== false) &&
            !languageLocked &&
            !(
              isWebSocket &&
              (fileLanguage === Language.DOCKERFILE ||
                fileLanguage === Language.YAML)
            )
          ) {
            handleLanguageChange(fileLanguage);
          }

          insertImportedCode(fileCode);
        } catch (error) {
          console.error("Failed to import code file:", error);
          window.alert("Не удалось прочитать файл с кодом.");
        }
      },
      [standalone, handleLanguageChange, insertImportedCode, isTeacher, isWebSocket, language, languageLocked, sqliteWorkspace]
    );

    const getEditableCodeFromEditor = useCallback(() => {
      const view = editor.current;
      const currentDoc =
        view?.state.doc.toString() || `${codeBefore}${value}${codeAfter}`;

      if (currentDoc.startsWith(codeBefore) && currentDoc.endsWith(codeAfter)) {
        return currentDoc.slice(
          codeBefore.length,
          currentDoc.length - codeAfter.length
        );
      }

      return value;
    }, [codeAfter, codeBefore, value]);

    const displayedFileName =
      fileName ||
      (language === Language.DOCKERFILE
        ? "Dockerfile"
        : language === Language.YAML
        ? "config.yaml"
        : `script.${fileExtension}`);
    const sqliteExport = language === Language.SQL ? sqliteWorkspace : undefined;

    const handleDownloadClick = useCallback(async () => {
      const codeToDownload = getEditableCodeFromEditor();

      if (sqliteExport) await sqliteExport.restore();
      if (!codeToDownload.trim() && !sqliteExport?.hasDatabase) {
        window.alert("Нет кода для скачивания.");
        return;
      }

      let blob: Blob;
      let downloadName = displayedFileName;
      if (sqliteExport) {
        setExportingSqlite(true);
        try {
          const localArchive = await sqliteExport.makeArchive(codeToDownload);
          if (localArchive) {
            blob = localArchive;
          } else {
            const result = await api.runCode({ program: codeToDownload, export_sqlite: true, timeout: 30 }, Language.SQL);
            if (!result.result || !result.sqlite_archive) {
              window.alert(result.output || "Не удалось создать архив SQL и базы. Проверьте скрипт.");
              return;
            }
            const bytes = Uint8Array.from(atob(result.sqlite_archive), character => character.charCodeAt(0));
            blob = new Blob([bytes], { type: "application/zip" });
          }
          downloadName = displayedFileName.replace(/\.sql$/i, "") + ".zip";
        } catch {
          window.alert("Не удалось скачать SQL и базу. Попробуйте ещё раз.");
          return;
        } finally {
          setExportingSqlite(false);
        }
      } else {
        blob = new Blob([codeToDownload], { type: "text/plain;charset=utf-8" });
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    }, [displayedFileName, getEditableCodeFromEditor, sqliteExport]);

    return (
      <div
        className="code-editor-surface flex flex-col relative h-full rounded-lg overflow-clip bg-ide-editor"
        data-testid="code-editor-shell"
      >
        <div className="code-editor-toolbar shrink-0 px-3 py-2 border-b border-ide-border bg-ide-secondary flex flex-wrap justify-between items-center gap-x-2 gap-y-1">
          <span className="text-ide-text-secondary text-sm">
            {displayedFileName}
          </span>
          <div className="code-editor-toolbar-actions ml-auto flex shrink-0 items-center gap-2">
            <EditorSearch key={JSON.stringify([scope,language])} view={activeView} language={language} light={lightTheme} workspace={sqliteWorkspace} issue={issue} restricted={Boolean(codeBefore || codeAfter || effectiveReadOnly)} />
            <input
              ref={fileInputRef}
              type="file"
              accept={sqliteWorkspace && !languageLocked ? `${CODE_FILE_ACCEPT},.zip` : CODE_FILE_ACCEPT}
              className="hidden"
              onChange={handleCodeFileChange}
            />
            <div className="code-editor-file-actions flex shrink-0 items-center gap-1">
              <button
                type="button"
                className="code-file-action-button"
                onClick={handleUploadClick}
                disabled={effectiveReadOnly}
                title="Загрузить файл с кодом"
                aria-label="Загрузить файл с кодом"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <path d="M17 8 12 3 7 8" />
                  <path d="M12 3v12" />
                </svg>
              </button>
              <button
                type="button"
                className="code-file-action-button"
                onClick={handleDownloadClick}
                title="Скачать код"
                aria-label="Скачать код"
                aria-busy={exportingSqlite}
                disabled={exportingSqlite}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <path d="M7 10l5 5 5-5" />
                  <path d="M12 15V3" />
                </svg>
              </button>
            </div>
            {onToggleTheme ? (
              <button
                type="button"
                className="code-theme-button"
                onClick={onToggleTheme}
                role="switch"
                aria-checked={lightTheme}
                aria-label="Светлая тема"
              >
                <span className="code-theme-thumb" aria-hidden="true">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    {lightTheme ? (
                      <><circle cx="8" cy="8" r="2.6" /><path d="M8 1.5v1.25M8 13.25v1.25M1.5 8h1.25M13.25 8h1.25M3.4 3.4l.9.9m7.4 7.4.9.9m0-9.2-.9.9m-7.4 7.4-.9.9" /></>
                    ) : (
                      <path d="M13.5 10.2A5.6 5.6 0 0 1 5.8 2.5a5.7 5.7 0 1 0 7.7 7.7Z" />
                    )}
                  </svg>
                </span>
              </button>
            ) : null}
            <Select aria-label="Язык программирования"
              items={[
                { key: Language.JS, label: "JS" },
                { key: Language.BASH, label: "Bash" },
                { key: Language.CPP, label: "C++" },
                { key: Language.PY, label: "Python" },
                { key: Language.JAVA, label: "Java" },
                { key: Language.SQL, label: "SQL" },
                { key: Language.DART, label: "Dart" },
                { key: Language.HTML, label: "HTML" },
                ...(standalone || isWebSocket ? Object.entries(runtimes).map(([key,label])=>({key,label})) : []),
                ...(!isWebSocket
                  ? [
                      { key: Language.DOCKERFILE, label: "Dockerfile" },
                      { key: Language.YAML, label: "YAML" },
                      // Keep imported stylesheets readable, but offer HTML for new pages.
                      ...(standalone ? Object.entries(formats)
                        .filter(([key]) => key !== Language.CSS || language === Language.CSS)
                        .map(([key, label]) => ({key, label})) : []),
                    ]
                  : []),
              ]}
              selectedKeys={[language]}
              isDisabled={(!isWebSocket && isTeacher === false) || languageLocked}
              onChange={(e) => handleLanguageChange(e.target.value as Language)}
              size={"sm"}
              className="code-language-select min-w-[100px] w-auto bg-[#333] rounded-xl"
              classNames={lightTheme ? { popoverContent: "light code-language-menu-light", value: "!text-[#413554]", selectorIcon: "!text-[#413554]" } : undefined}
              variant={"bordered"}
              placeholder={"Язык программирования"}
            >
              {(item) => <SelectItem key={item.key}>{item.label}</SelectItem>}
            </Select>
          </div>
        </div>
        <div className="flex-1 min-h-0 flex flex-col overflow-auto">
          {missingSharedBounds.before && <pre data-testid="restored-room-prefix" className="m-0 p-3 shrink-0 max-h-48 overflow-auto text-ide-text-secondary">{codeBefore}</pre>}
          <div ref={editorContainer} className="flex-1 min-h-[160px] overflow-auto" />
          {missingSharedBounds.after && <pre data-testid="restored-room-suffix" className="m-0 p-3 shrink-0 max-h-48 overflow-auto text-ide-text-secondary">{codeAfter}</pre>}
        </div>
      </div>
    );
  }
);

CodeEditor.displayName = "CodeEditor";

export default CodeEditor;

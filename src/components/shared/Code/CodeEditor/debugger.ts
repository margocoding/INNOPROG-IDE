import { createContext } from "react";
import {
  Compartment,
  RangeSet,
  StateEffect,
  StateField,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutterLineClass,
  lineNumbers,
} from "@codemirror/view";

export function debugLanguage(lang: string) {
  return lang === "py"
    ? "Python"
    : lang === "cpp"
      ? "C++"
      : lang === "java"
        ? "Java"
        : undefined;
}

export const DebugLauncher = createContext<((view: EditorView) => void) | null>(
  null,
);
export const pausedLine = StateEffect.define<number>();
const toggle = StateEffect.define<number>();
const dot = new (class extends GutterMarker {
  elementClass = "ide-breakpoint";
})();
const active = Decoration.line({ class: "ide-paused-line" });

const pointMarkers = (field: StateField<number[]>) =>
  gutterLineClass.compute([field, "doc"], (state) =>
    RangeSet.of(
      state.field(field).map((n) => dot.range(state.doc.line(n).from)),
      true,
    ),
  );
export const observedPoints = StateEffect.define<number[]>();
export const observerTools = [
  EditorView.editorAttributes.of({ class: "ide-debug-observer" }),
  StateField.define<number[]>({
    create: () => [],
    update(lines, tr) {
      for (const e of tr.effects)
        if (e.is(observedPoints))
          return e.value.filter(
            (n) => Number.isSafeInteger(n) && n > 0 && n <= tr.newDoc.lines,
          );
      return tr.docChanged ? [] : lines;
    },
    provide: pointMarkers,
  }),
];
export const breakpoints = StateField.define<number[]>({
  create: () => [],
  update(lines, tr) {
    if (tr.docChanged)
      lines = Array.from(
        new Set(
          lines.flatMap((n) => {
            const old = tr.startState.doc.line(n);
            if (
              old.to < tr.startState.doc.length &&
              tr.changes.touchesRange(old.from, old.to + 1) === "cover"
            )
              return [];
            return [tr.newDoc.lineAt(tr.changes.mapPos(old.from, 1)).number];
          }),
        ),
      );
    for (const e of tr.effects)
      if (e.is(toggle)) {
        lines = lines.includes(e.value)
          ? lines.filter((n) => n !== e.value)
          : [...lines, e.value];
      }
    return lines;
  },
  provide: pointMarkers,
});

export function flip(view: EditorView, line: number) {
  view.dispatch({ effects: toggle.of(line) });
}

export const debugListener = new Compartment();
export const pauseHighlight = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged) return Decoration.none;
    for (const effect of tr.effects)
      if (effect.is(pausedLine)) {
        const n = effect.value;
        return n > 0 && n <= tr.newDoc.lines
          ? Decoration.set([active.range(tr.newDoc.line(n).from)])
          : Decoration.none;
      }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});
export const debugTools = [
  debugListener.of([]),
  breakpoints,
  lineNumbers({
    domEventHandlers: {
      mousedown(view, line, event) {
        if (!(event instanceof MouseEvent) || event.button !== 0) return false;
        event.preventDefault();
        flip(view, view.state.doc.lineAt(line.from).number);
        return true;
      },
    },
  }),
  EditorView.editorAttributes.of({ class: "ide-debug-ready" }),
  pauseHighlight,
];

export type Variable = [string, string, Variable[]?];
function validVariable(v: unknown, depth = 0): v is Variable {
  return (
    depth <= 4 &&
    Array.isArray(v) &&
    typeof v[0] === "string" &&
    typeof v[1] === "string" &&
    (v.length === 2 ||
      (v.length === 3 &&
        Array.isArray(v[2]) &&
        v[2].every((child) => validVariable(child, depth + 1))))
  );
}
export type Pause = {
  line: number;
  stack: string[];
  variables: Variable[];
};
type DebugState = {
  pause?: Pause;
  prompt?: string;
  error?: string;
  output: string;
  sequence: number;
};
export function readEvents(
  transcript: string,
  marker: string,
  doc: Text,
  compiled = false,
): DebugState {
  const result: DebugState = { output: "", sequence: 0 };
  if (!marker) return result;
  const helper = marker.replace(/-/g, "").slice(0, 12);
  const rows = transcript.split(/\r?\n/);
  for (const [i, row] of rows.entries()) {
    const index = row.indexOf(marker);
    if (compiled) {
      // Compilers can repeat the instrumented statement and its shifted column.
      // Keep the original line and diagnostic instead of printing generated probes.
      if (row.includes(helper) && index < 0) continue;
      if (
        index < 0 &&
        /^\s*(?:\d+\s*\|\s*)?\^~*\s*$/.test(row) &&
        rows[i - 1]?.includes(helper)
      )
        continue;
      // Preserve stdout that precedes a probe. The tty also echoes commands.
      if (index < 0) {
        result.output += row + (i < rows.length - 1 ? "\n" : "");
        continue;
      }
      result.output += row.slice(0, index);
    }
    if (index < 0) continue;
    try {
      const data = JSON.parse(row.slice(index + marker.length));
      if (typeof data.output === "string") {
        result.output += data.output;
        continue;
      }
      if (typeof data.prompt === "string") {
        result.prompt = data.prompt;
        result.sequence++;
        continue;
      }
      if (typeof data.error === "string") {
        result.error = data.error;
        result.prompt = undefined;
      }
      if (
        !Number.isInteger(data.line) ||
        data.line < 1 ||
        data.line > doc.lines
      )
        continue;
      if (
        !Array.isArray(data.stack) ||
        !data.stack.every((x: unknown) => typeof x === "string")
      )
        continue;
      if (
        !Array.isArray(data.variables) ||
        !data.variables.every((pair: unknown) => validVariable(pair))
      )
        continue;
      result.pause = data;
      result.prompt = undefined;
      result.sequence++;
    } catch {
      /* The current console frame may still be arriving. */
    }
  }
  return result;
}

// Runs as an ordinary learner program inside the existing Python console sandbox.
// Only line-control commands are accepted. There is no expression evaluator.
export function debugProgram(code: string, marker: string, points: number[]) {
  return String.raw`import sys, json, termios, traceback, builtins, reprlib, types, linecache
source = ${JSON.stringify(code)}
prefix = ${JSON.stringify(marker)}
points = set(${JSON.stringify(points)})
filename = "script.py"
linecache.cache[filename] = (len(source), None, source.splitlines(True), filename)
raw_in, raw_out = sys.stdin, sys.stdout
attrs = termios.tcgetattr(raw_in)
attrs[3] &= ~termios.ECHO
termios.tcsetattr(raw_in, termios.TCSANOW, attrs)
def emit(**event):
    raw_out.write(prefix + json.dumps(event,ensure_ascii=False) + "\n")
    raw_out.flush()
class Writer:
    encoding = "utf-8"
    def write(self, text):
        if text: emit(output=text)
        return len(text)
    def flush(self): pass
def ask(prompt=""):
    emit(prompt=str(prompt))
    line = raw_in.readline()
    if not line: raise EOFError
    return line.rstrip("\r\n")
def stack_of(frame):
    stack = []
    while frame and frame.f_code.co_filename == filename:
        stack.append(frame)
        frame = frame.f_back
    return stack
def variable(name, val, budget, depth=0):
    kind = type(val)
    container = kind in (tuple,list,dict,set,frozenset)
    if container:
        text = kind.__name__ + " (" + str(len(val)) + ")"
    elif kind in (str,int,float,bool,bytes,complex,type(None)):
        text = reprlib.repr(val)
    else:
        text = "<"+kind.__name__+">"
    item = [name[:60],text[:160]]
    if container and val:
        if depth >= 4 or budget[0] <= 0:
            item[1] += " …"
            return item
        children = []
        entries = val.items() if kind is dict else enumerate(val)
        for key, child in entries:
            if len(children)>=12 or budget[0]<=0:
                item[1] += " …"
                break
            budget[0]-=1
            label = (reprlib.repr(key) if type(key) in (str,int,float,bool) else "<"+type(key).__name__+">") if kind is dict else "["+str(key)+"]"
            children.append(variable(label,child,budget,depth+1))
        item.append(children)
    return item
def describe(frame):
    stack = stack_of(frame)
    values = []
    budget = [40]
    for name,val in frame.f_locals.items():
        if name.startswith("__") or isinstance(val, (types.ModuleType, types.FunctionType, type)): continue
        values.append(variable(name,val,budget))
        if len(values)>=32: break
    return dict(line=frame.f_lineno,stack=[f.f_code.co_name for f in stack[:12]],variables=values)
mode = "continue" if points else "step"
target = None
def trace(frame,event,arg):
    global mode,target,points
    if frame.f_code.co_filename != filename: return None
    if event=="return" and frame is target:
        target = frame.f_back
    if event=="line" and (mode=="step" or frame is target or frame.f_lineno in points):
        emit(**describe(frame))
        cmd = json.loads(raw_in.readline())
        points = set(cmd["points"])
        mode = cmd["mode"]
        target = frame if mode=="next" else frame.f_back if mode=="out" else None
    return trace
sys.stdout=sys.stderr=Writer()
builtins.input=ask
try:
    program=compile(source, filename, "exec")
    sys.settrace(trace)
    exec(program, {"__name__":"__main__", "__file__":filename})
except Exception as error:
    sys.settrace(None)
    tb=error.__traceback__
    while tb.tb_next: tb=tb.tb_next
    frame=tb.tb_frame
    info=describe(frame) if frame.f_code.co_filename==filename else dict(line=getattr(error,"lineno",0),stack=[],variables=[])
    emit(error="".join(traceback.format_exception_only(type(error),error)).strip(),**info)
finally:
    sys.settrace(None)
`;
}

export type DebugCommand = {
  id: string;
  type: string;
  value?: string | number;
};
export type DebugAction = (type: string, value?: string | number) => void;
export type DebugFrame = {
  id: string;
  owner?: string;
  running: boolean;
  ready: boolean;
  prompt: string | null;
  expanded: string[];
  source: string;
  status: string;
  pause: Pause | null;
  output: string;
  error: string;
  points: number[];
};
export const ObservedDebug = createContext<
  (DebugFrame & { command: DebugAction }) | null
>(null);

// Match an incoming frame to the editor even when the Yjs update arrives later.
export function sourceKey(source: string) {
  let hash = 0;
  for (let i = 0; i < source.length; i++)
    hash = (Math.imul(31, hash) + source.charCodeAt(i)) | 0;
  return source.length + "-" + hash;
}

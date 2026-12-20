"""Run against Vite and the local analysis bridge with real language servers."""
import os
import json

from playwright.sync_api import expect, sync_playwright

BASE = os.getenv("IDE_TEST_URL", "http://localhost:3000")
CASES = {
    "cpp": ("""#include <bits/stdc++.h>
struct Demo { int scoreValue; };
int twice(int a) { return a*2; }
int main() {
    std::vector<int> a;
    Demo d;
    int bad = "x";
    /*cursor*/
}""", "push", "push_back"),
    "java": ("""public class Main {
    int scoreValue;
    int twice(int a) { return a*2; }
    void test() {
        String a = "";
        Main d = new Main();
        int bad = "x";
        /*cursor*/
    }
}""", "substr", "substring"),
}


def check(browser, lang, program, prefix, method):
    page = browser.new_page(viewport={"width": 390 if lang == "java" else 1150, "height": 810})
    page.set_default_timeout(15000)
    print(lang, "starting", flush=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    clean = []
    def report(frame):
        message = json.loads(frame)
        if message.get("method") == "textDocument/publishDiagnostics":
            if not any(d.get("severity") == 1 for d in message["params"]["diagnostics"]):
                clean.append(True)
    page.on("websocket", lambda ws: ws.on("framereceived", report) if "/analysis/" in ws.url else None)
    page.goto(f"{BASE}/?lang={lang}", wait_until="domcontentloaded")
    editor = page.locator(".cm-content").first
    editor.click()
    keys = page.keyboard
    keys.press("ControlOrMeta+a")
    before, after = program.split("/*cursor*/")
    keys.insert_text(before + after)
    for _ in after:
        keys.press("ArrowLeft")
    menu = page.locator(".cm-tooltip-autocomplete")
    error_line = editor.locator(".cm-line").filter(has_text="int bad")
    expect(error_line.locator(".cm-lintRange-error").first).to_be_visible(timeout=15000)
    point = editor.evaluate("""el => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while(walker.nextNode()){
        const n = walker.currentNode, i = n.data.indexOf("scoreValue");
        if(i < 0) continue;
        const r = new Range(); r.setStart(n, i); r.setEnd(n, i+10);
        const b = r.getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2];
      }
    }""")
    page.mouse.move(*point)
    expect(page.locator(".cm-lsp-hover-tooltip")).to_contain_text("scoreValue")
    page.mouse.move(0, 0)
    keys.type("d.sco")
    expect(menu).to_contain_text("scoreValue")
    keys.press("Tab")
    expect(editor).to_contain_text("d.scoreValue")
    keys.type("; a." + prefix)
    expect(menu).to_contain_text(method)
    keys.press("Enter")
    expect(editor).to_contain_text("a." + method + "(")
    keys.press("End")
    keys.type("; twice(")
    expect(page.locator(".cm-lsp-signature")).to_contain_text("int")
    keys.press("Escape")
    keys.press("ControlOrMeta+a")
    clean.clear()
    keys.insert_text(program.replace('"x"', '42').replace("/*cursor*/", "twice(3);"))
    for _ in range(100):
        if clean:
            break
        page.wait_for_timeout(100)
    assert clean, "No clean diagnostic report after correction"
    expect(page.locator(".cm-lintRange-error")).to_have_count(0)
    page.reload(wait_until="domcontentloaded")
    expect(editor).to_contain_text("twice(3);")
    expect(editor).to_contain_text("int bad = 42;")
    assert not errors, errors
    page.close()
    print(lang, "OK")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel=os.getenv("IDE_BROWSER") or None)
    for language, case in CASES.items():
        check(browser, language, *case)
    for lang in CASES:
        page = browser.new_page()
        page.add_init_script("""
          window.WebSocket = class extends WebSocket {
            constructor(url, ...args) {
              super(url, ...args);
              if (this.url.includes("/analysis/")) this.close();
            }
          };
        """)
        page.goto(f"{BASE}/?lang={lang}")
        editor = page.locator(".cm-content").first
        editor.click()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("fo")
        expect(page.locator(".cm-tooltip-autocomplete")).to_contain_text("Шаблон")
        page.keyboard.press("Tab")
        expect(editor).to_contain_text("for (int")
        page.close()
        print(lang, "offline OK")
    browser.close()

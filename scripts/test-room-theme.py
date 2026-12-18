"""With npm start running, use Python Playwright and Chromium to check room portals."""

import os

from playwright.sync_api import expect, sync_playwright

ORIGIN = "http://127.0.0.1:" + os.getenv("PORT", "3000")
# Replace only the room transport in Vite. Render actual components, portals and CSS.
ROOM = """
const noop = () => {};
const room = {
  telegramId: "123", isJoinedRoom: true, isConnected: true, isTeacher: true,
  roomMembers: [
    {telegramId: "123", username: "Анна", online: true, isYourself: true},
    {telegramId: "456", online: true, profile: {first_name: "Иван", position: "Ученик"}}
  ],
  roomPermissions: {studentCursorEnabled: false, studentSelectionEnabled: true, studentEditCodeEnabled: true},
  language: "py", cursors: [], selections: [], updatesFromProps: [], isCodeQueueRestored: true,
  selectLesson: noop, sendEditMember: noop, sendRoomPermissions: noop, completeSession: noop,
  onSendUpdate: noop, sendSelection: noop, sendCursorPosition: noop, sendChangeLanguage: noop,
  socket: {
    connected: true, on: noop, off: noop, timeout() { return this; },
    emit(name, data, reply) {
      if (name === "room-console" && reply) reply(null, {ok: true, enabled: true, seen: true, run: null});
    }
  }
};
export const useWebSocket = () => room;
"""


def fixture(route):
    url = route.request.url
    if not url.startswith(ORIGIN + "/") or "/bot-api/" in url:
        route.abort()
    elif "/src/hooks/useWebSocket.ts" in url:
        route.fulfill(content_type="application/javascript", body=ROOM)
    elif url.endswith("/lessons/personal"):
        route.fulfill(json=[{"id": "test", "moduleId": 1, "title": "Сумма", "language": "py", "description": "Сложите числа"}])
    elif "/lessons/" in url:
        route.fulfill(json=[{"id": 1, "name": "Python", "language": "py"}] if url.endswith("/modules") else [])
    else:
        route.continue_()


def check(page):
    page.route("**/*", fixture)
    page.goto(ORIGIN + "/?roomId=test&telegramId=123&roomToken=fake")
    theme = page.locator(".code-theme-button")
    trigger = page.locator(".lesson-trigger")
    white = "rgb(255, 255, 255)"
    muted = "rgb(247, 245, 251)"
    text = "rgb(37, 33, 54)"

    expect(trigger).to_have_css("background-color", "rgb(29, 36, 48)")
    theme.click()
    expect(trigger).to_have_css("background-color", white)
    page.get_by_label("Настройки", exact=True).click()
    rows = page.locator("[data-slot=content] .bg-ide-secondary")
    expect(rows).to_have_count(4)
    for row in rows.all():
        expect(row).to_have_css("background-color", muted)
        expect(row.locator(".text-ide-text-primary")).to_have_css("color", text)
    page.keyboard.press("Escape")
    page.get_by_label("Участники комнаты", exact=True).click()
    expect(page.locator(".room-members-panel")).to_have_css("background-color", white)
    page.keyboard.press("Escape")
    page.get_by_label("Открыть профиль — Иван").first.click()
    expect(page.get_by_role("dialog")).to_have_css("background-color", muted)
    page.keyboard.press("Escape")
    page.get_by_label("Изменить моё имя в комнате").first.click()
    expect(page.get_by_text("Имя участника", exact=True)).to_have_css("color", text)
    page.keyboard.press("Escape")
    trigger.click()
    modal = page.locator(".lesson-modal")
    expect(modal).to_have_css("background-color", white)
    expect(page.locator(".lesson-field")).to_have_css("background-color", muted)
    page.get_by_text("Мои задачи", exact=True).click()
    page.locator(".lesson-field input").first.click()
    page.get_by_role("option", name="Python").click()
    page.get_by_label("Список личных задач").click()
    expect(page.locator(".lesson-personal-list")).to_have_css("background-color", white)
    page.get_by_label("Добавить задачу").click()
    editors = page.locator(".lesson-code-field .cm-editor")
    expect(editors).to_have_count(2)
    for editor in editors.all():
        expect(editor).to_have_css("background-color", white)
    page.get_by_label("Условие задачи", exact=True).fill("```python\nprint(12)\n```")
    page.locator(".lesson-description-action").first.click()
    expect(page.locator(".lesson-markdown-code-toolbar")).to_have_css("background-color", muted)
    page.reload()
    expect(trigger).to_have_css("background-color", white)
    theme.click()
    trigger.click()
    expect(modal).to_have_css("background-color", "rgb(33, 37, 48)")


def check_cabinet(page):
    parent = "https://app.innoprog.ru"
    page.route("**/*", fixture)
    page.add_init_script("localStorage.setItem('innoprog-task-ide-theme', 'light')")
    page.route(parent + "/", lambda route: route.fulfill(
        content_type="text/html",
        body=f'<iframe style="width:100%;height:100%;border:0" src="{ORIGIN}/?platforma=app&theme=dark&parent_origin={parent}"></iframe>',
    ))
    page.goto(parent + "/")
    frame = page.frames[1]
    editor = frame.locator(".cm-content").first
    expect(editor).to_be_visible(timeout=15000)
    expect(frame.locator(".code-theme-button")).to_have_count(0)
    expect(frame.locator("body")).not_to_have_class("light")
    editor.click()
    page.keyboard.insert_text("print(42)")
    frame.evaluate("""() => {
      const data = {type:'innoprog:theme', theme:'light', preference:'light'};
      window.dispatchEvent(new MessageEvent('message', {source: parent, origin:'https://evil.example', data}));
      window.dispatchEvent(new MessageEvent('message', {source: window, origin:'https://app.innoprog.ru', data}));
    }""")
    assert not frame.evaluate("document.body.classList.contains('light')")
    for theme in ("light", "dark", "light"):
        page.evaluate("""theme => document.querySelector('iframe').contentWindow.postMessage(
          {type:'innoprog:theme', theme, preference:'system'}, '%s')""" % ORIGIN, theme)
        frame.wait_for_function("light => document.body.classList.contains('light') === light",
                                arg=theme == "light", timeout=5000)
        assert frame.evaluate("document.documentElement.classList.contains('ide-loading-light')") == (theme == "light")
        expect(editor).to_contain_text("print(42)")
        assert frame.evaluate("localStorage.getItem('innoprog-task-ide-theme')") == "light"


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        check_cabinet(browser.new_page(color_scheme="light", permissions=["local-network-access"]))
        for width in (1440, 390):
            check(browser.new_page(color_scheme="dark", viewport={"width": width, "height": 860}))
        browser.close()

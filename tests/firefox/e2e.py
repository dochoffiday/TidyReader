"""End-to-end test in real (headless) Firefox.

    pip install selenium pypdf
    node tests/dev-server.mjs            # in another terminal
    python tests/firefox/e2e.py [output-dir]

What it does:
  1. runs the in-browser harness suites (DOM ops, extraction, sanitiser, Markdown, RSVP text) in Firefox
  2. installs the extension as a temporary add-on
  3. opens the fixture article, clicks the real toolbar button, and checks the viewer tab
  4. applies presets in the viewer and prints to PDF through Firefox's print engine
"""
import base64
import json
import os
import pathlib
import shutil
import sys
import time
import traceback

from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.print_page_options import PrintOptions
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait

ROOT = pathlib.Path(__file__).resolve().parents[2]
BASE = "http://localhost:5173"
FIREFOX = r"C:\Program Files\Mozilla Firefox\firefox.exe"
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "dist" / "e2e"
OUT.mkdir(parents=True, exist_ok=True)

results = []


def step(name):
    def wrap(fn):
        try:
            detail = fn()
            results.append((name, True, detail or ""))
            print(f"PASS  {name}" + (f"  [{detail}]" if detail else ""), flush=True)
        except Exception as exc:  # keep going: later steps may still be informative
            results.append((name, False, str(exc)))
            print(f"FAIL  {name}\n      {exc}", flush=True)
            if "-v" in sys.argv:
                traceback.print_exc()
        return fn

    return wrap


def wait_for(driver, predicate, timeout=20, message="timed out"):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = predicate()
            if last:
                return last
        except Exception as exc:  # noqa: BLE001
            last = exc
        time.sleep(0.25)
    raise AssertionError(f"{message} (last: {last})")


# Lets WebDriver run privileged "chrome" scripts, needed to press the real toolbar button. It only
# applies to the throwaway Firefox (temporary profile) that this script launches.
os.environ["MOZ_REMOTE_ALLOW_SYSTEM_ACCESS"] = "1"

options = Options()
options.binary_location = FIREFOX
options.add_argument("-headless")
options.add_argument("--width=1400")
options.add_argument("--height=1000")
# Downloads go to a folder we can look in, without a prompt.
DOWNLOADS = OUT / "downloads"
shutil.rmtree(DOWNLOADS, ignore_errors=True)
DOWNLOADS.mkdir(parents=True)
options.set_preference("browser.download.folderList", 2)
options.set_preference("browser.download.dir", str(DOWNLOADS))
options.set_preference("browser.download.useDownloadDir", True)
options.set_preference("browser.download.alwaysOpenPanel", False)
driver = webdriver.Firefox(options=options)
driver.set_window_size(1400, 1000)

try:
    # ------------------------------------------------------------------ 1. harness suites in Firefox
    for page in ("dom.test.html", "extract.test.html", "markdown.test.html", "reading.test.html"):
        @step(f"harness in Firefox: {page}")
        def _(page=page):
            driver.get(f"{BASE}/tests/harness/{page}")
            res = wait_for(driver, lambda: driver.execute_script("return window.__results || null"), 30, "suite did not finish")
            bad = [r for r in res["results"] if not r["ok"]]
            assert not bad, "; ".join(f"{r['name']}: {r['error']}" for r in bad)
            return f"{res['total']} tests"

    # ------------------------------------------------------------------ 2. install the extension
    addon_id = {}

    @step("install the extension as a temporary add-on")
    def _():
        addon_id["id"] = driver.install_addon(str(ROOT), temporary=True)
        assert addon_id["id"] == "tidyreader@local", addon_id["id"]
        return addon_id["id"]

    uuid = {}

    @step("find the extension's internal URL")
    def _():
        driver.set_context("chrome")
        raw = driver.execute_script("return Services.prefs.getStringPref('extensions.webextensions.uuids')")
        driver.set_context("content")
        uuid["v"] = json.loads(raw)["tidyreader@local"]
        return uuid["v"]

    ext = lambda path: f"moz-extension://{uuid['v']}/{path}"  # noqa: E731

    @step("viewer under the real extension CSP: empty state renders")
    def _():
        driver.get(ext("viewer/viewer.html"))
        wait_for(driver, lambda: driver.execute_script("return !document.getElementById('empty').hidden"), 10, "empty state hidden")
        assert driver.execute_script("return typeof browser.storage.session.get") == "function"

    # ------------------------------------------------------------------ 3. real toolbar click
    article_handle = {}

    @step("click the real toolbar button on the fixture article")
    def _():
        driver.switch_to.new_window("tab")
        article_handle["h"] = driver.current_window_handle
        driver.get(f"{BASE}/tests/fixtures/article.html")
        before = set(driver.window_handles)
        driver.set_context("chrome")
        found = driver.execute_script(
            """
            const w = Services.wm.getMostRecentWindow('navigator:browser');
            const id = 'tidyreader_local-browser-action';
            try { w.CustomizableUI.addWidgetToArea(id, 'nav-bar'); } catch (e) {}
            const item = w.document.getElementById(id);
            const btn = item && item.querySelector('.unified-extensions-item-action-button, toolbarbutton');
            if (!btn) return 'no button';
            // A full press: a bare .click() on the container does not reach the extension.
            for (const t of ['mousedown', 'mouseup', 'click']) {
              btn.dispatchEvent(new w.MouseEvent(t, {bubbles: true, cancelable: true, button: 0, view: w}));
            }
            return 'clicked';
            """
        )
        driver.set_context("content")
        assert found == "clicked", found
        wait_for(driver, lambda: len(driver.window_handles) > len(before), 20, "no new tab opened by the extension")
        viewer = (set(driver.window_handles) - before).pop()
        driver.switch_to.window(viewer)
        wait_for(driver, lambda: driver.current_url.startswith("moz-extension://"), 10, "new tab is not the viewer")
        return driver.current_url.split("#")[0].split("/", 3)[3]

    @step("viewer shows the extracted article, without the page furniture")
    def _():
        wait_for(driver, lambda: driver.execute_script("return document.getElementById('doc-title').textContent"), 10, "viewer never loaded the job")
        text = driver.execute_script("return document.getElementById('host').shadowRoot.getElementById('pf-content').textContent")
        for want in ("The Quiet Return of the Printed Page", "Why now?", "How to print well"):
            assert want in text, f"missing: {want}"
        for dont in ("Most read", "We use cookies", "First!", "never see this hidden"):
            assert dont not in text, f"should be gone: {dont}"
        sources = driver.execute_script("return [...document.querySelectorAll('#source option')].map(o => o.value)")
        assert sources == ["article", "page"], sources
        driver.save_screenshot(str(OUT / "viewer-default.png"))
        return f"{len(text)} chars"

    @step("header layout: title, rule, [icon address], site name, [author ... date]")
    def _():
        r = driver.execute_script(
            """
            const root = document.getElementById('host').shadowRoot.getElementById('pf-content');
            const box = (sel) => { const el = root.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return {l: b.left, r: b.right, t: b.top, b: b.bottom}; };
            return {title: box('.pf-title'), source: box('.pf-source'), icon: box('.pf-favicon'), url: box('.pf-url'),
                    date: box('.pf-date'), site: box('.pf-site'), by: box('.pf-by'), credit: box('.pf-credit'),
                    rule: getComputedStyle(root.querySelector('.pf-top')).borderBottomWidth,
                    dateText: root.querySelector('.pf-date') && root.querySelector('.pf-date').textContent};
            """
        )
        for part in ("title", "source", "icon", "url", "date", "site", "by", "credit"):
            assert r[part], f"{part} missing: {r}"
        assert r["rule"] == "1px", r["rule"]
        assert r["title"]["b"] <= r["source"]["t"] + 1, "the address row sits under the title"
        assert r["icon"]["r"] <= r["url"]["l"] + 1, "icon is left of the address"
        assert r["site"]["t"] >= r["source"]["b"] - 1, "site name is below the address row"
        assert r["credit"]["t"] >= r["site"]["b"] - 1, "the author row is below the site name"
        assert r["by"]["l"] <= r["credit"]["l"] + 1, "author is flush left"
        assert r["by"]["r"] < r["date"]["l"], "date is to the right of the author"
        assert abs(r["date"]["r"] - r["credit"]["r"]) <= 1, "date is flush right"
        assert abs((r["date"]["t"] + r["date"]["b"]) - (r["by"]["t"] + r["by"]["b"])) <= 6, "date shares the author's line"
        assert "2026" in r["dateText"], r["dateText"]

    @step("toolbar: [Delete, arrow] then [Select, Edit, Span, Break, Browse]; Select is the default")
    def _():
        r = driver.execute_script(
            """
            const rect = (el) => { const b = el.getBoundingClientRect(); return {l: b.left, r: b.right, t: b.top, b: b.bottom}; };
            const modes = document.getElementById('modes');
            const order = [...modes.querySelectorAll('button[role=radio]')].map((b) => b.textContent.trim());
            const checked = [...modes.querySelectorAll('[role=radio][aria-checked=true]')].map((b) => b.dataset.mode);
            const main = document.getElementById('delete-main'), more = document.getElementById('delete-more');
            const split = document.getElementById('delete-split'), others = document.querySelector('#modes button[data-mode="select"]').parentElement;
            const border = (el) => getComputedStyle(el).borderTopWidth;
            const out = {order, checked, caretRightOfMain: rect(more).l >= rect(main).r - 1, mainLabel: main.textContent,
                         groups: {separate: split !== others, bordered: border(split) === '1px' && border(others) === '1px',
                                  gap: rect(others).l - rect(split).r, deleteFirst: rect(split).r <= rect(others).l,
                                  deleteGroupHasCaret: split.contains(more) && !others.contains(more)}};

            more.click();
            const menu = document.querySelector('#delete-split .menu');
            out.menuOpen = !menu.hidden;
            out.items = [...menu.querySelectorAll('.menu-label')].map((b) => b.textContent.trim());
            const m = rect(menu);
            const hit = document.elementFromPoint((m.l + m.r) / 2, (m.t + m.b) / 2);
            out.menuNotClipped = !!hit && !!hit.closest('.menu');
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
            out.escapeCloses = menu.hidden && more.getAttribute('aria-expanded') === 'false';

            more.click();
            menu.querySelector('[data-id="section"]').click();
            out.afterSection = {label: main.textContent, checked: [...modes.querySelectorAll('[role=radio][aria-checked=true]')].map((b) => b.dataset.mode), closed: menu.hidden};
            more.click();
            menu.querySelector('[data-id="delete"]').click();
            out.afterElement = {label: main.textContent, checked: [...modes.querySelectorAll('[role=radio][aria-checked=true]')].map((b) => b.dataset.mode)};
            document.querySelector('#modes button[data-mode="select"]').click();

            const bar = document.getElementById('selbar'), toolbar = document.getElementById('toolbar'), quick = document.getElementById('quick-remove');
            out.selbar = {inToolbar: toolbar.contains(bar), leftOfQuick: rect(bar).r <= rect(quick).l + 1, top: rect(bar).t - rect(toolbar).t,
                          count: document.getElementById('selcount').textContent, actionsDisabled: document.getElementById('sel-actions').disabled};
            return out;
            """
        )
        assert r["order"] == ["Delete", "Select", "Edit", "Span", "Break", "Browse"], r["order"]
        g = r["groups"]
        assert g["separate"] and g["bordered"] and g["deleteGroupHasCaret"], f"Delete and its arrow are their own group: {g}"
        assert g["deleteFirst"] and g["gap"] >= 4, f"the Delete group sits left of, and apart from, the other tools: {g}"
        assert r["checked"] == ["select"], f"Select should be the default tool: {r['checked']}"
        assert r["caretRightOfMain"], "the drop-down toggle sits on the right of Delete"
        assert r["mainLabel"] == "Delete", r["mainLabel"]
        assert r["menuOpen"] and r["items"] == ["Element", "Section", "To end"], r["items"]
        assert r["menuNotClipped"], "the drop-down must not be clipped by the toolbar"
        assert r["escapeCloses"], "Escape closes the drop-down"
        assert r["afterSection"] == {"label": "Delete section", "checked": ["section"], "closed": True}, r["afterSection"]
        assert r["afterElement"] == {"label": "Delete", "checked": ["delete"]}, r["afterElement"]
        sb = r["selbar"]
        assert sb["inToolbar"] and sb["leftOfQuick"] and sb["top"] < 40, f"selection controls sit at the top left: {sb}"
        assert sb["count"] == "Nothing selected" and sb["actionsDisabled"], sb

    @step("click-to-delete works in Firefox (and Undo restores)")
    def _():
        n = driver.execute_script(
            """
            document.getElementById('delete-main').click(); // Select is the default tool
            const root = document.getElementById('host').shadowRoot.getElementById('pf-content');
            const p = root.querySelectorAll('p')[3];
            const r = p.getBoundingClientRect();
            const opts = {bubbles: true, composed: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4};
            p.dispatchEvent(new MouseEvent('mousemove', opts)); p.dispatchEvent(new MouseEvent('click', opts));
            const after = root.querySelectorAll('p').length;
            document.getElementById('undo').click();
            return [after, root.querySelectorAll('p').length];
            """
        )
        assert n[0] == n[1] - 1, n

    @step("delete tools show the trash-can cursor in the viewer, other tools do not")
    def _():
        got = driver.execute_script(
            """
            const shadow = document.getElementById('host').shadowRoot;
            const root = shadow.getElementById('pf-content');
            const p = root.querySelectorAll('p')[1];
            const out = {};
            const pick = (mode) => {
              if (['delete', 'section', 'toend'].includes(mode)) {
                document.getElementById('delete-more').click();
                document.querySelector(`#delete-split .menu [data-id="${mode}"]`).click();
              } else {
                document.querySelector(`#modes button[data-mode="${mode}"]`).click();
              }
            };
            for (const mode of ['delete', 'section', 'toend', 'select', 'span', 'browse']) {
              pick(mode);
              const r = p.getBoundingClientRect();
              p.dispatchEvent(new MouseEvent('mousemove', {bubbles: true, composed: true, clientX: r.left + 4, clientY: r.top + 4}));
              out[mode] = getComputedStyle(p).cursor.includes('data:image/svg+xml');
            }
            pick('select');
            return out;
            """
        )
        want = {"delete": True, "section": True, "toend": True, "select": False, "span": False, "browse": False}
        assert got == want, got

    @step("selection: Actions menu wraps blocks in a quote, removes the quote, deletes; Undo reverses each")
    def _():
        r = driver.execute_script(
            """
            const root = document.getElementById('host').shadowRoot.getElementById('pf-content');
            const paras = () => [...root.querySelectorAll('p')].filter((p) => !p.closest('blockquote'));
            const quotes = () => root.querySelectorAll('blockquote').length;
            const click = (el, extra = {}) => {
              const b = el.getBoundingClientRect();
              const o = {bubbles: true, composed: true, cancelable: true, clientX: b.left + 4, clientY: b.top + 4, ...extra};
              el.dispatchEvent(new MouseEvent('mousemove', o)); el.dispatchEvent(new MouseEvent('click', o));
            };
            const act = (id) => { document.getElementById('sel-actions').click(); document.querySelector(`#selbar .menu [data-id="${id}"]`).click(); };
            const toast = () => document.getElementById('toast').textContent;
            const out = {};
            document.querySelector('#modes button[data-mode="select"]').click();

            const [a, b] = paras().slice(1, 3);
            const aText = a.textContent, bText = b.textContent, all = root.textContent;
            const q0 = quotes();
            click(a); click(b);
            out.count = document.getElementById('selcount').textContent;
            out.enabled = !document.getElementById('sel-actions').disabled;
            document.getElementById('sel-actions').click();
            out.items = [...document.querySelectorAll('#selbar .menu .menu-label')].map((x) => x.textContent.trim());
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
            out.escapeKeepsSelection = document.getElementById('selcount').textContent === out.count;

            act('quote');
            out.wrapped = {added: quotes() - q0, inQuotes: !!a.closest('blockquote') && !!b.closest('blockquote'), textSame: root.textContent === all,
                           toast: toast(), selection: document.getElementById('selcount').textContent, disabled: document.getElementById('sel-actions').disabled};
            document.getElementById('undo').click();
            out.undoWrap = quotes() === q0;

            document.getElementById('redo').click();
            click([...root.querySelectorAll('blockquote p')].find((p) => p.textContent === aText));
            act('unquote');
            out.unquoted = {quotes: quotes() === q0, toast: toast(), textSame: root.textContent === all};

            const target = paras()[3], tText = target.textContent, n0 = root.querySelectorAll('p').length;
            click(target);
            act('delete');
            out.deleted = {gone: root.querySelectorAll('p').length === n0 - 1, selection: document.getElementById('selcount').textContent};
            document.getElementById('undo').click();
            out.undoDelete = root.textContent.includes(tText);
            return out;
            """
        )
        assert r["count"] == "2 selected" and r["enabled"], r
        assert r["items"] == ["Delete", "Wrap in quote", "Remove quote", "Edit HTML…"], r["items"]
        assert r["escapeKeepsSelection"], "Escape closes the menu without clearing the selection"
        w = r["wrapped"]
        assert w["added"] >= 1 and w["inQuotes"] and w["textSame"], w
        assert w["toast"].startswith("Wrapped 2 blocks"), w["toast"]
        assert w["selection"] == "Nothing selected" and w["disabled"], w
        assert r["undoWrap"], "Undo takes the quote away again"
        assert r["unquoted"]["quotes"] and r["unquoted"]["textSame"] and r["unquoted"]["toast"].startswith("Removed 1 quote"), r["unquoted"]
        assert r["deleted"]["gone"] and r["deleted"]["selection"] == "Nothing selected", r["deleted"]
        assert r["undoDelete"], "Undo brings the deleted paragraph back"

    # ------------------------------------------------------------------ 3b. More menu: Markdown and RSVP
    TITLE = "The Quiet Return of the Printed Page"

    def toast_text():
        return driver.execute_script("const t = document.getElementById('toast'); return t.hidden ? '' : t.textContent")

    def click_more(item_id):
        driver.execute_script(
            "document.getElementById('more').click(); document.querySelector(`#print-split .menu [data-id='${arguments[0]}']`).click();",
            item_id,
        )

    @step("More menu next to Print: Save as Markdown, RSVP reader, Export settings…")
    def _():
        r = driver.execute_script(
            """
            const rect = (el) => { const b = el.getBoundingClientRect(); return {l: b.left, r: b.right, t: b.top, b: b.bottom}; };
            const print = document.getElementById('print'), more = document.getElementById('more');
            const out = {rightOfPrint: rect(more).l >= rect(print).r - 1, sameRow: Math.abs(rect(more).t - rect(print).t) < 4,
                         label: more.getAttribute('aria-label'), expandedBefore: more.getAttribute('aria-expanded')};
            more.click();
            const menu = document.querySelector('#print-split .menu');
            out.open = !menu.hidden;
            out.items = [...menu.querySelectorAll('.menu-label')].map((b) => b.textContent.trim());
            const m = rect(menu);
            out.onScreen = m.l >= 0 && m.r <= window.innerWidth && m.b <= window.innerHeight;
            const hit = document.elementFromPoint((m.l + m.r) / 2, m.t + 12);
            out.notClipped = !!hit && !!hit.closest('.menu');
            out.separated = getComputedStyle(menu.querySelector('[data-id="settings"]')).borderTopWidth === '1px';
            out.focusedFirst = document.activeElement && document.activeElement.dataset.id;
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
            out.escapeCloses = menu.hidden && document.activeElement === more;
            return out;
            """
        )
        assert r["rightOfPrint"] and r["sameRow"], f"the drop-down sits next to Print: {r}"
        assert r["open"] and r["items"] == ["Save as Markdown", "RSVP reader", "Export settings…"], r["items"]
        assert r["onScreen"] and r["notClipped"], f"the menu must be fully on screen: {r}"
        assert r["separated"], "Export settings… is set apart by a line"
        assert r["focusedFirst"] == "markdown" and r["escapeCloses"], r
        driver.execute_script("document.getElementById('more').click()")
        driver.save_screenshot(str(OUT / "viewer-more-menu.png"))
        driver.execute_script("document.getElementById('more').click()")

    @step("Export settings… opens the section (below Custom CSS); three choices; the save location is described and follows the choice")
    def _():
        click_more("settings")
        r = driver.execute_script(
            """
            const sec = document.getElementById('export-sec');
            const vis = (sel) => { const el = document.querySelector(sel); return !!el && !el.closest('[hidden]') && el.getClientRects().length > 0; };
            const where = () => document.getElementById('export-where').textContent;
            const set = (path, value) => {
              const el = document.querySelector(`[data-pref="${path}"]`);
              if (el.type === 'checkbox') el.checked = value; else el.value = value;
              el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true}));
            };
            const sections = [...document.querySelectorAll('#sidebar details.sec')].map((d) => d.dataset.sec);
            const target = document.querySelector('[data-pref="markdown.target"]');
            const out = {open: sec.open, focused: document.activeElement.id, sections,
                         options: [...target.options].map((o) => [o.value, o.textContent.trim()]),
                         whereDefault: where(), folderShown: vis('[data-pref="markdown.folder"]'), tagsShown: vis('[data-pref="markdown.tags"]'),
                         helpShown: [...document.querySelectorAll('#export-sec .help[data-when]')].filter((p) => !p.hidden).length};
            set('markdown.target', 'downloads');
            out.whereDownloads = where(); out.afterDownloads = vis('[data-pref="markdown.folder"]');
            set('markdown.target', 'ask');
            out.whereAsk = where(); out.afterAsk = vis('[data-pref="markdown.folder"]');
            set('markdown.properties', false); out.tagsHidden = !vis('[data-pref="markdown.tags"]'); set('markdown.properties', true);
            set('markdown.fileName', '{date} {title}'); out.whereTemplate = where(); set('markdown.fileName', '{title}');
            set('markdown.target', 'folder');
            out.whereBack = where();
            return out;
            """
        )
        assert r["open"] and r["focused"] == "pref-target", r
        assert r["sections"][-2:] == ["css", "export"], f"Export & reading comes after Custom CSS: {r['sections']}"
        assert r["options"] == [["downloads", "Downloads folder"], ["folder", "A different folder"], ["ask", "Ask me each time"]], r["options"]
        assert r["whereDefault"] == f"Saved to: Downloads / TidyReader / {TITLE}.md", r["whereDefault"]
        assert r["folderShown"] and r["tagsShown"], r
        assert r["helpShown"] == 1, "one explanation at a time"
        assert r["whereDownloads"] == f"Saved to: Downloads / {TITLE}.md" and not r["afterDownloads"], r
        assert "Firefox will ask" in r["whereAsk"] and not r["afterAsk"], r
        assert r["tagsHidden"], "the tags box only matters when properties are on"
        assert "2026" in r["whereTemplate"] and TITLE in r["whereTemplate"], r["whereTemplate"]
        assert r["whereBack"] == r["whereDefault"], r["whereBack"]
        driver.execute_script("document.getElementById('export-sec').scrollIntoView({block: 'start'})")
        driver.save_screenshot(str(OUT / "viewer-export-settings.png"))

    @step("preferences are saved (and a blank file name falls back to {title})")
    def _():
        r = driver.execute_script(
            """
            const set = (path, value) => { const el = document.querySelector(`[data-pref="${path}"]`); el.value = value; el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); };
            set('markdown.folder', 'Reading/Clips'); set('markdown.fileName', '');
            return new Promise((resolve) => setTimeout(async () => {
              const got = (await browser.storage.local.get('tr.prefs'))['tr.prefs'];
              resolve({stored: got && got.markdown, shownName: document.querySelector('[data-pref="markdown.fileName"]').value,
                       where: document.getElementById('export-where').textContent});
            }, 600));
            """
        )
        assert r["stored"]["folder"] == "Reading/Clips" and r["stored"]["target"] == "folder", r["stored"]
        assert set(r["stored"]) == {"target", "folder", "fileName", "properties", "titleHeading", "images", "tags"}, f"only the current settings are stored: {r['stored']}"
        assert r["shownName"] == "{title}", "leaving the box blank shows the default that will be used"
        assert r["where"] == f"Saved to: Downloads / Reading / Clips / {TITLE}.md", r["where"]
        driver.execute_script(
            "const el = document.querySelector('[data-pref=\"markdown.folder\"]'); el.value = 'TidyReader'; el.dispatchEvent(new Event('input', {bubbles: true}));"
        )

    @step("Save as Markdown writes a real file into Downloads/TidyReader with front matter, headings and no page furniture")
    def _():
        click_more("markdown")
        wait_for(driver, lambda: toast_text().startswith("Saved"), 20, "no 'Saved' message")
        shown = toast_text()
        path = DOWNLOADS / "TidyReader" / f"{TITLE}.md"
        wait_for(driver, lambda: path.exists() and path.stat().st_size > 0, 10, f"file missing: {path}")
        assert path.name in shown and "TidyReader" in shown, f"the message names the saved file: {shown}"
        text = path.read_bytes().decode("utf-8")
        assert text.startswith("---\ntitle: "), text[:80]
        head, _, body = text.partition("\n---\n")
        for want in (f'title: "{TITLE}"', "source: ", "created: ", "tags:\n  - clippings"):
            assert want in head, f"front matter lacks {want!r}:\n{head}"
        assert f"# {TITLE}" in body and "\n## Why now?" in body and "How to print well" in body, body[:400]
        for dont in ("Most read", "We use cookies", "First!", "never see this hidden", "Restore all", "Print / Save as PDF"):
            assert dont not in text, f"should not be in the note: {dont}"
        return f"{path.stat().st_size} bytes"

    @step("Save as Markdown reflects your edits (a deleted paragraph is not in the file) and never overwrites")
    def _():
        gone = driver.execute_script(
            """
            document.querySelector('#modes button[data-mode="select"]').click();
            document.getElementById('delete-main').click();
            const root = document.getElementById('host').shadowRoot.getElementById('pf-content');
            const p = root.querySelectorAll('p')[3];
            const text = p.textContent.trim();
            const r = p.getBoundingClientRect();
            const o = {bubbles: true, composed: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4};
            p.dispatchEvent(new MouseEvent('mousemove', o)); p.dispatchEvent(new MouseEvent('click', o));
            return text;
            """
        )
        assert len(gone) > 20, gone
        click_more("markdown")
        wait_for(driver, lambda: len(list((DOWNLOADS / "TidyReader").glob("*.md"))) == 2, 20, "second file missing")
        first = DOWNLOADS / "TidyReader" / f"{TITLE}.md"
        other = [f for f in (DOWNLOADS / "TidyReader").glob("*.md") if f != first][0]
        assert gone[:40] in first.read_bytes().decode("utf-8").replace("\\", ""), "the first file still has the paragraph"
        assert gone[:40] not in other.read_bytes().decode("utf-8").replace("\\", ""), "the second file must not have the deleted paragraph"
        driver.execute_script("document.getElementById('undo').click()")
        return other.name

    @step("Downloads folder target: the file goes straight into Downloads, not into a sub-folder")
    def _():
        driver.execute_script(
            """
            const el = document.querySelector('[data-pref="markdown.target"]');
            el.value = 'downloads'; el.dispatchEvent(new Event('input', {bubbles: true}));
            """
        )
        click_more("markdown")
        wait_for(driver, lambda: toast_text().startswith("Saved"), 20, "no 'Saved' message")
        path = DOWNLOADS / f"{TITLE}.md"
        wait_for(driver, lambda: path.exists() and path.stat().st_size > 0, 10, f"file missing: {path}")
        assert len(list((DOWNLOADS / "TidyReader").glob("*.md"))) == 2, "nothing new went into the sub-folder"
        driver.execute_script(
            """
            const el = document.querySelector('[data-pref="markdown.target"]');
            el.value = 'folder'; el.dispatchEvent(new Event('input', {bubbles: true}));
            """
        )

    @step("RSVP reader: opens over the page, shows the first word, plays and pauses, speed is remembered, Esc closes")
    def _():
        click_more("rsvp")
        r = driver.execute_script(
            """
            const el = document.getElementById('rsvp'), word = () => ['.l > span', '.p', '.r > span'].map((s) => el.querySelector(s).textContent).join('');
            const rect = (n) => { const b = el.querySelector(n).getBoundingClientRect(); return (b.left + b.right) / 2; };
            return {open: !el.hidden, inert: document.getElementById('app').inert, first: word(), pivot: el.querySelector('.p').textContent,
                    pivotCentred: Math.abs(rect('.p') - window.innerWidth / 2) < 3, play: document.getElementById('rsvp-play').textContent,
                    progress: document.getElementById('rsvp-progress').textContent, wpm: document.getElementById('rsvp-wpm').textContent,
                    title: document.getElementById('rsvp-title').textContent, focusInside: el.contains(document.activeElement)};
            """
        )
        assert r["open"] and r["inert"], f"the reader covers and disables the page: {r}"
        assert r["first"] == "The" and r["pivot"] == "h", f"starts with the title: {r}"
        assert r["pivotCentred"], "the pivot letter sits in the middle of the window"
        assert r["play"] == "Play" and r["wpm"] == "300 wpm" and r["focusInside"], r
        assert r["progress"].startswith("Word 1 of "), r["progress"]
        total = int(r["progress"].split(" of ")[1].split(" ")[0])
        driver.save_screenshot(str(OUT / "viewer-rsvp.png"))

        def key(k, **kw):
            driver.execute_script(
                "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', Object.assign({key: arguments[0], bubbles: true, cancelable: true}, arguments[1])))", k, kw
            )

        def index():
            return int(driver.execute_script("return document.getElementById('rsvp-progress').textContent").split(" ")[1])

        key(" ")
        assert driver.execute_script("return document.getElementById('rsvp-play').textContent") == "Pause"
        wait_for(driver, lambda: index() >= 4, 10, "the words never advanced")
        key(" ")
        assert driver.execute_script("return document.getElementById('rsvp-play').textContent") == "Play"
        at = index()
        time.sleep(0.8)
        assert index() == at, "paused means paused"
        key("ArrowRight", shiftKey=True)
        assert index() == at + 1, "Shift+Right steps one word"
        key("ArrowLeft")
        assert index() == 1, f"Left goes back to the start of the sentence: {index()}"
        key("ArrowUp")
        assert driver.execute_script("return document.getElementById('rsvp-wpm').textContent") == "325 wpm"
        saved = driver.execute_script(
            "return new Promise((r) => setTimeout(async () => r((await browser.storage.local.get('tr.prefs'))['tr.prefs'].rsvp.wpm), 600))"
        )
        assert saved == 325, f"the speed was saved: {saved}"
        assert driver.execute_script("return document.querySelector('[data-pref=\"rsvp.wpm\"]').value") == "325", "and shown in the settings"
        key("Escape")
        closed = driver.execute_script(
            "return {hidden: document.getElementById('rsvp').hidden, inert: document.getElementById('app').inert, focus: document.activeElement.id}"
        )
        assert closed == {"hidden": True, "inert": False, "focus": "more"}, closed
        click_more("rsvp")
        assert driver.execute_script("return document.getElementById('rsvp-wpm').textContent") == "325 wpm"
        driver.execute_script("document.getElementById('rsvp-close').click()")
        return f"{total} words"

    @step("RSVP reader skips the title when the title block is off, and does not read the page behind it")
    def _():
        def count():
            click_more("rsvp")
            n = int(driver.execute_script("return document.getElementById('rsvp-progress').textContent").split(" of ")[1].split(" ")[0])
            first = driver.execute_script("return document.querySelector('#rsvp .l > span').textContent + document.querySelector('#rsvp .p').textContent + document.querySelector('#rsvp .r > span').textContent")
            driver.execute_script("document.getElementById('rsvp-close').click()")
            return n, first

        with_title, first_with = count()
        driver.execute_script(
            "const c = document.querySelector('[data-bind=\"header.title\"]'); c.checked = false; c.dispatchEvent(new Event('input', {bubbles: true}));"
        )
        without, first_without = count()
        driver.execute_script(
            "const c = document.querySelector('[data-bind=\"header.title\"]'); c.checked = true; c.dispatchEvent(new Event('input', {bubbles: true}));"
        )
        assert with_title - without == len(TITLE.split()), (with_title, without)
        assert first_with == "The" and first_without != "The", (first_with, first_without)

    # ------------------------------------------------------------------ 4. presets + print
    def pick_preset(preset_id):
        driver.execute_script(
            "const s = document.getElementById('preset-select'); s.value = arguments[0]; s.dispatchEvent(new Event('change'));",
            preset_id,
        )

    def print_pdf(name, **kw):
        po = PrintOptions()
        po.background = True
        for k, v in kw.items():
            setattr(po, k, v)
        pdf = base64.b64decode(driver.print_page(po))
        path = OUT / f"{name}.pdf"
        path.write_bytes(pdf)
        return path

    def pdf_info(path):
        from pypdf import PdfReader

        r = PdfReader(str(path))
        pages = [p.extract_text() or "" for p in r.pages]
        box = r.pages[0].mediabox
        return len(pages), (round(float(box.width)), round(float(box.height))), pages

    @step("print to PDF: default preset, UI hidden, content present")
    def _():
        pick_preset("builtin:default")
        path = print_pdf("default")
        n, size, pages = pdf_info(path)
        text = "\n".join(pages)
        assert "The Quiet Return of the Printed Page" in text and "What comes next" in text
        for ui in ("Restore all", "Remove all", "Print / Save as PDF", "Undo"):
            assert ui not in text, f"UI leaked into the printout: {ui}"
        return f"{n} pages, {size[0]}x{size[1]}pt"

    @step("print to PDF: Two columns preset is two columns on Letter paper")
    def _():
        pick_preset("builtin:two-column")
        time.sleep(0.3)
        path = print_pdf("two-column")
        n, size, pages = pdf_info(path)
        assert size in ((612, 792), (792, 612)), f"page size {size}"
        from pypdf import PdfReader

        # Collect x positions of text on page 1; two columns means two clusters of line starts.
        xs = []
        page = PdfReader(str(path)).pages[0]
        page.extract_text(visitor_text=lambda t, cm, tm, fd, fs: xs.append(round(tm[4])) if t.strip() else None)
        left = [x for x in xs if x < size[0] / 2]
        right = [x for x in xs if x >= size[0] / 2]
        assert left and right, f"all text starts on one side: {sorted(set(xs))[:10]}"
        return f"{n} pages, {size[0]}x{size[1]}pt, {len(left)} left / {len(right)} right fragments"

    @step("print to PDF: three-column landscape newspaper preset")
    def _():
        pick_preset("builtin:newspaper")
        time.sleep(0.3)
        path = print_pdf("newspaper")
        n, size, pages = pdf_info(path)
        assert size[0] > size[1], f"expected landscape, got {size}"
        return f"{n} pages, {size[0]}x{size[1]}pt"

    @step("page-break mark forces a new page")
    def _():
        pick_preset("builtin:default")
        driver.execute_script(
            """
            const root = document.getElementById('host').shadowRoot.getElementById('pf-content');
            root.querySelectorAll('h2')[2].setAttribute('data-pf-break', 'page');
            """
        )
        path = print_pdf("page-break")
        n, size, pages = pdf_info(path)
        starts = [i for i, t in enumerate(pages) if t.lstrip().startswith("The numbers")]
        assert starts, f"'The numbers' does not start a page; page starts: {[t.strip()[:20] for t in pages]}"
        return f"'The numbers' starts page {starts[0] + 1} of {n}"

    @step("screenshot of the two-column viewer")
    def _():
        pick_preset("builtin:two-column")
        time.sleep(0.4)
        driver.save_screenshot(str(OUT / "viewer-two-column.png"))

    # ------------------------------------------------------------------ 5. links at the end
    # The "Whole page" source of the fixture has real links (the menu, the related stories): 7 addresses.
    def links_state():
        return driver.execute_script(
            """
            const sr = document.getElementById('host').shadowRoot;
            const list = sr.getElementById('pf-links'), root = sr.getElementById('pf-content');
            return {hidden: list.hidden,
                    items: [...list.querySelectorAll('li')].map((li) => li.textContent.replace(/\\s+/g, ' ').trim()),
                    numbered: root.querySelectorAll('[data-pf-ref]').length,
                    below: list.getBoundingClientRect().top >= root.getBoundingClientRect().bottom - 1,
                    mark: (() => { const a = root.querySelector('[data-pf-ref]'); return a ? getComputedStyle(a, '::after').content.replace(/"\\s+"/g, '') : null; })()};
            """
        )

    def set_check(bind, value):
        driver.execute_script(
            "const c = document.querySelector(`[data-bind=\"${arguments[0]}\"]`); c.checked = arguments[1]; c.dispatchEvent(new Event('input', {bubbles: true}));",
            bind,
            value,
        )

    def pick_source(source):
        driver.execute_script("const s = document.getElementById('source'); s.value = arguments[0]; s.dispatchEvent(new Event('change'));", source)

    @step("links at the end: switching it on numbers the links and lists each address below the article")
    def _():
        pick_preset("builtin:default")
        pick_source("page")
        before = links_state()
        assert before["hidden"] and not before["items"] and before["numbered"] == 0, before
        set_check("links.index", True)
        after = links_state()
        assert len(after["items"]) == 7, after
        assert after["items"][0].startswith("[1]") and after["items"][0].endswith("localhost:5173"), after["items"][0]
        assert any("Why we still love maps" in i and i.endswith("/c") for i in after["items"]), after["items"]
        assert after["numbered"] == 7 and after["mark"] == '"[1]"', after
        assert not after["hidden"] and after["below"], after
        assert driver.execute_script("return document.getElementById('preset-state').textContent").startswith("Unsaved"), "it is part of the preset"
        driver.save_screenshot(str(OUT / "viewer-links.png"))
        driver.execute_script("document.getElementById('host').shadowRoot.getElementById('pf-links').scrollIntoView({block: 'center'})")
        driver.save_screenshot(str(OUT / "viewer-links-list.png"))
        return f"{len(after['items'])} addresses"

    @step("links at the end: deleting renumbers the list, undo and redo bring it back, and the history never holds the numbers")
    def _():
        driver.execute_script(
            "const i = document.getElementById('selector'); i.value = 'a[href$=\"/world\"]'; document.getElementById('selector-form').dispatchEvent(new Event('submit', {cancelable: true}));"
        )
        gone = links_state()
        assert len(gone["items"]) == 6 and not any(i.endswith("/world") for i in gone["items"]), gone["items"]
        assert [i.split(" ")[0] for i in gone["items"]] == [f"[{n}]" for n in range(1, 7)], gone["items"]
        driver.execute_script("document.getElementById('undo').click()")
        back = links_state()
        assert len(back["items"]) == 7 and any(i.endswith("/world") for i in back["items"]), back["items"]
        driver.execute_script("document.getElementById('redo').click()")
        assert len(links_state()["items"]) == 6
        driver.execute_script("document.getElementById('undo').click()")
        html = driver.execute_script("return document.getElementById('host').shadowRoot.getElementById('pf-content').innerHTML")
        assert html.count("data-pf-ref") == 7, "the live article carries the numbers"
        assert len(links_state()["items"]) == 7, "undone again: all seven are listed"

    @step("links at the end: printed to PDF the list is last, below the article, and the numbers are in the text")
    def _():
        path = print_pdf("links")
        n, size, pages = pdf_info(path)
        text = "\n".join(pages)
        assert "Links" in text and "[1]" in text and "[7]" in text, text[-600:]
        assert text.rfind("Links") > text.find("What comes next"), "the list comes after the article"
        assert "localhost:5173/world" in text.replace("\n", "")
        return f"{n} pages"

    @step("links at the end: the list only, no numbers in the text; and off again leaves nothing behind")
    def _():
        set_check("links.numbers", False)
        only = links_state()
        assert only["mark"] in ("none", "normal") and len(only["items"]) == 7, only
        number = driver.execute_script("return getComputedStyle(document.getElementById('host').shadowRoot.querySelector('#pf-links .pf-ref-n')).display")
        assert number == "none", f"no numbers in the list either: {number}"
        set_check("links.numbers", True)
        set_check("links.index", False)
        off = links_state()
        assert off["hidden"] and not off["items"] and off["numbered"] == 0, off
        pick_source("article")
        pick_preset("builtin:default")

    # ------------------------------------------------------------------ 6. editing text and HTML
    # Real key presses and mouse clicks, because contenteditable behaviour is the browser's own.
    def js(script, *args):
        return driver.execute_script("const sr = document.getElementById('host').shadowRoot, root = sr.getElementById('pf-content');" + script, *args)

    def para(start):
        return js("return [...root.querySelectorAll('p')].find((p) => p.textContent.startsWith(arguments[0]))", start)

    def keys(*actions):
        chain = ActionChains(driver)
        chain.send_keys(*actions).perform()

    def chord(modifier, key):
        ActionChains(driver).key_down(modifier).send_keys(key).key_up(modifier).perform()

    def article_text():
        return js("return root.textContent").replace(" ", " ")  # Firefox keeps a leading space as a non-breaking one

    def paragraphs():
        return js("return root.querySelectorAll('p').length")

    @step("edit tool: typing, Enter, Backspace and Delete change the text; no block is deleted by a key")
    def _():
        driver.execute_script("document.getElementById('restore').click(); document.querySelector('#modes button[data-mode=\"edit\"]').click();")
        assert js("return [root.getAttribute('contenteditable'), sr.getElementById('pf-page').getAttribute('data-pf-tool')]") == ["true", "edit"]
        before = paragraphs()
        p = para("For two decades")
        driver.execute_script("arguments[0].scrollIntoView({block: 'center'})", p)
        ActionChains(driver).click(p).perform()
        keys(Keys.END)
        keys(" Typed WORDS here")
        keys(Keys.BACKSPACE, Keys.BACKSPACE, Keys.BACKSPACE, Keys.BACKSPACE)
        assert "Typed WORDS" in article_text() and "WORDS here" not in article_text(), article_text()[:600]
        keys(Keys.ENTER)
        keys("A brand new paragraph")
        made = js("return [...root.querySelectorAll('p')].filter((e) => e.textContent.startsWith('A brand new paragraph')).length")
        assert made == 1 and paragraphs() == before + 1, (made, before, paragraphs())
        keys(Keys.HOME, Keys.DELETE)
        assert " brand new paragraph" in article_text() and "A brand new" not in article_text(), "Delete removed the first character"
        assert paragraphs() == before + 1, "and no block"
        driver.save_screenshot(str(OUT / "viewer-editing.png"))
        return f"{before} -> {paragraphs()} paragraphs"

    @step("edit tool: Ctrl+Z undoes typing; the Undo and Redo buttons step through recorded typing")
    def _():
        time.sleep(1.4)  # the pause that records an undo step
        keys(" MARKER")
        assert "MARKER" in article_text()
        chord(Keys.CONTROL, "z")
        assert "MARKER" not in article_text() and "brand new paragraph" in article_text(), "native undo, not a page-level step"
        time.sleep(1.4)
        assert not driver.execute_script("return document.getElementById('undo').disabled")
        driver.execute_script("document.getElementById('undo').focus(); document.getElementById('undo').click()")
        steps = 1
        while "Typed WORDS" in article_text() and steps < 8:
            driver.execute_script("document.getElementById('undo').click()")
            steps += 1
        assert "Typed WORDS" not in article_text() and "brand new paragraph" not in article_text(), "all typing undone"
        for _i in range(steps):
            driver.execute_script("document.getElementById('redo').click()")
        assert "Typed WORDS" in article_text() and "brand new paragraph" in article_text(), "and redone"
        assert js("return root.getAttribute('contenteditable')") == "true", "still editing after undo and redo"
        # the browser's own undo must not scramble an article that was just replaced by Undo
        snapshot = article_text()
        ActionChains(driver).click(para("For two decades")).perform()
        chord(Keys.CONTROL, "z")
        assert article_text() == snapshot, "Ctrl+Z right after Undo/Redo changes nothing"
        return f"{steps} step(s)"

    @step("edit tool: paste inserts plain text only")
    def _():
        driver.execute_script("const i = document.getElementById('selector'); i.value = 'PASTED<b>bold</b>'; i.focus(); i.select();")
        chord(Keys.CONTROL, "c")
        driver.execute_script("document.getElementById('selector').value = ''")
        p = para("For two decades")
        ActionChains(driver).click(p).perform()
        bold = js("return root.querySelectorAll('b').length")
        chord(Keys.CONTROL, "v")
        assert "PASTED<b>bold</b>" in article_text(), "the markup is text, not markup"
        assert js("return root.querySelectorAll('b').length") == bold

    @step("edit tool: a new title is used for the PDF file name, the typed text prints, Esc leaves the tool")
    def _():
        title = js("return root.querySelector('.pf-title')")
        driver.execute_script("arguments[0].scrollIntoView({block: 'center'})", title)
        ActionChains(driver).click(title).perform()
        keys(Keys.END)
        keys(" Revised")
        driver.execute_script("window.dispatchEvent(new Event('beforeprint'))")
        assert driver.title.endswith("Revised"), driver.title
        path = print_pdf("edited")
        n, size, pages = pdf_info(path)
        text = "\n".join(pages)
        assert "Revised" in text and "brand new paragraph" in text, text[:500]
        keys(Keys.ESCAPE)
        left = js("return root.hasAttribute('contenteditable')")
        checked = driver.execute_script("return document.querySelector('#modes button[data-mode][aria-checked=true]').dataset.mode")
        assert not left and checked == "select", (left, checked)

    @step("edit tool: a pause records a step without moving the text cursor, also with the link list on")
    def _():
        pick_source("page")
        set_check("links.index", True)
        try:
            driver.execute_script("document.querySelector('#modes button[data-mode=\"edit\"]').click()")
            p = para("Three pressures")
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'})", p)
            ActionChains(driver).click(p).perform()
            keys("abc")
            time.sleep(1.4)
            keys("def")
            assert "abcdef" in article_text(), "the cursor stayed where it was"
            # typing inside a link renames its entry in the list after the pause, and the click does not follow it
            link = js("return [...root.querySelectorAll('a')].find((a) => a.textContent === 'Why we still love maps')")
            driver.execute_script("arguments[0].scrollIntoView({block: 'center'})", link)
            tabs = len(driver.window_handles)
            ActionChains(driver).click(link).perform()
            keys("QQ")
            time.sleep(1.4)
            items = links_state()["items"]
            assert any("QQ" in i and i.endswith("/c") for i in items), items
            assert len(driver.window_handles) == tabs, "clicking the link did not open it"
        finally:
            driver.execute_script("document.querySelector('#modes button[data-mode=\"select\"]').click()")
            set_check("links.index", False)
            pick_source("article")

    def pick_block(element):
        driver.execute_script("arguments[0].scrollIntoView({block: 'center'})", element)
        ActionChains(driver).click(element).perform()

    def open_html_editor():
        driver.execute_script("document.getElementById('sel-actions').click()")
        driver.execute_script("document.querySelector('#selbar .menu [data-id=\"html\"]').click()")
        return driver.execute_script("const d = document.getElementById('html-dialog'); return d.open ? document.getElementById('html-text').value : null")

    @step("edit HTML: the selected block opens as HTML, Ctrl+Enter applies it sanitised, Undo restores it")
    def _():
        driver.execute_script("document.getElementById('restore').click()")
        pick_block(para("Three pressures"))
        shown = open_html_editor()
        assert shown and shown.startswith("<p>Three pressures") and "pf-sel" not in shown, shown
        driver.save_screenshot(str(OUT / "viewer-edit-html.png"))
        driver.execute_script("document.getElementById('html-apply').focus()")
        keys(Keys.DELETE)
        assert para("Three pressures") is not None, "a key pressed in the dialog does not delete the selection"
        box = driver.find_element(By.ID, "html-text")
        box.clear()
        box.send_keys('<h3 style="color: rgb(1, 2, 3)" onclick="alert(1)">Rewritten heading</h3><p>Rewritten body.</p>')
        chord(Keys.CONTROL, Keys.ENTER)
        r = js("const h = [...root.querySelectorAll('h3')].find((e) => e.textContent === 'Rewritten heading'); return h && [h.getAttribute('style'), h.hasAttribute('onclick'), h.nextElementSibling.textContent]")
        assert r == ["color: rgb(1, 2, 3)", False, "Rewritten body."], r
        assert "Three pressures" not in article_text()
        toast = driver.execute_script("return document.getElementById('toast').textContent")
        assert "onclick" in toast, toast
        assert driver.execute_script("return !document.getElementById('html-dialog').open")
        driver.execute_script("document.getElementById('undo').click()")
        assert "Three pressures" in article_text() and "Rewritten" not in article_text()

    @step("edit HTML: Esc cancels, and blocks that are apart are refused")
    def _():
        pick_block(para("Three pressures"))
        before = article_text()
        assert open_html_editor() is not None
        driver.find_element(By.ID, "html-text").send_keys("junk")
        keys(Keys.ESCAPE)
        assert driver.execute_script("return !document.getElementById('html-dialog').open") and article_text() == before
        pick_block(para("For two decades"))
        assert open_html_editor() is None, "two blocks that are apart"
        assert "next to each other" in driver.execute_script("return document.getElementById('toast').textContent")
        driver.execute_script("document.getElementById('sel-clear').click(); document.getElementById('restore').click()")

finally:
    try:
        driver.quit()
    except Exception:  # noqa: BLE001
        pass

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} steps passed. Artifacts in {OUT}")
sys.exit(1 if failed else 0)

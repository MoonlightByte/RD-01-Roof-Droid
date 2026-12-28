"""Exercise the generated Windows review page from disk, offline."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

page = Path(sys.argv[1]).resolve() / "Open-RD01-Maps.html"
errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch()
    p = b.new_page(viewport={"width": 1366, "height": 768}, offline=True)
    p.set_default_timeout(24000)
    p.on("request", lambda r: None if r.url.startswith("file:") else errors.append(r.url[:100]))
    p.on("pageerror", lambda e: errors.append(str(e)[:160]))
    p.goto(page.with_name("Open-RD01-3D.html").as_uri())
    p.wait_for_function("document.body.dataset.ready==='true'")
    assert p.get_attribute("#nx-three","aria-pressed") == "true"
    assert p.inner_text("#nx-distance") == "0.4 mi"
    assert p.inner_text("#nx-road") == "University Ave"
    assert p.is_visible(".nx-ship") and p.input_value("#scrub") == "0"
    p.goto(page.as_uri())
    p.wait_for_function("document.body.dataset.ready==='true'")
    assert p.get_attribute("#nx-two","aria-pressed") == "true"
    print("PASS approved 3D and 2D opening views")
    assert p.inner_text("#nx-distance") == "0.4 mi"
    assert p.inner_text("#nx-road") == "University Ave"
    assert p.inner_text("#nx-mph") == "35"
    p.click("#nx-sound")
    p.click("#nx-three")
    assert p.get_attribute("#nx-three","aria-pressed") == "true"
    p.click("#playback")
    p.wait_for_function("Number(document.querySelector('#scrub').value)>5")
    p.click("#playback")
    p.click("#restart")
    assert p.input_value("#scrub") == "0"
    print("PASS offline Riverside start, cue, speed, 3D, play, pause and reset")
    for i in range(12):
        p.select_option("#trip-list", str(i))
        assert p.input_value("#trip-list")==str(i) and p.is_hidden("#nx-drawer")
        p.click("#whole")
        assert p.get_attribute("#nx-two","aria-pressed") == "true"
        p.evaluate("()=>{const s=document.querySelector('#scrub');s.value=8850;s.dispatchEvent(new Event('input'))}")
        assert abs(int(p.input_value("#scrub"))-8850)<=1, (i,p.input_value("#scrub"))
        p.click("#nx-three")
        assert p.is_visible(".nx-ship") and 'mi' in p.inner_text("#nx-total")
    print("PASS all 12 trip presets, full route, scrub and return to follow")
    p.click("#plan")
    p.click("#nx-options")
    p.select_option("#nx-from","Newport Beach")
    p.select_option("#nx-to","Redondo Beach")
    p.click("#nx-go")
    assert p.is_hidden("#nx-drawer") and p.input_value("#trip-list")=="custom"
    p.click("#nx-two")
    p.click("#nx-in")
    p.click("#nx-out")
    p.mouse.move(660,350)
    p.mouse.down()
    p.mouse.move(730,320,steps=4)
    p.mouse.up()
    assert p.is_hidden(".nx-ship")
    p.click("#nx-orient")
    assert p.is_visible(".nx-ship")
    p.click("#expand")
    assert p.is_hidden("#review")
    p.keyboard.press("Escape")
    assert p.is_visible("#review")
    for width,height in [(1366,768),(1280,800),(1024,600),(1920,1080)]:
        p.set_viewport_size({"width":width,"height":height})
        assert p.locator("#expand").bounding_box()["x"]+p.locator("#expand").bounding_box()["width"]<=width, width
    assert not errors, errors
    print("PASS custom coastal route, pan, zoom, recenter, focus, desktop toolbar and file-only requests")
    p.click("#plan")
    p.fill("#nx-search","200 N Spring St Los Angeles")
    p.click("#nx-matches button:has-text('90012')")
    p.click("#nx-confirm")
    p.select_option("#nx-from","Riverside")
    p.click("#nx-go")
    assert p.is_hidden("#nx-drawer") and not errors, errors
    print("PASS offline numbered address, selected origin and preview")
    b.close()

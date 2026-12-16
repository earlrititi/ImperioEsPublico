"""Browser QA for the local calendar route. No actual reservations are submitted."""
from pathlib import Path
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout
import os

url=os.getenv("CALENDAR_TEST_URL","http://127.0.0.1:4331/calendario")
out=Path(os.getenv("CALENDAR_TEST_OUTPUT",str(Path.home()/"Desktop/SOFTWARE/IMPERIO E/CALENDARIO/CALENDARIO WEB/MODELO GLB")))
out.mkdir(parents=True,exist_ok=True)
expected=[("Cover_Sup",None),("Enero_Calendario","Enero_Lamina"),("Febrero_Calendario","Febrero_Lamina"),("Marzo_Calendario","Marzo_Lamina"),("Reserva_Base","Reserva_Reverso")]

def reject_cookies(page):
    # Local Astro developer toolbar can cover the mobile consent button.
    page.add_style_tag(content="astro-dev-toolbar { display: none !important; }")
    reject=page.locator("[data-cookie-reject]")
    try:
        reject.wait_for(state="visible",timeout=3000)
    except PlaywrightTimeout:
        return
    reject.click(timeout=5000)
    reject.wait_for(state="hidden",timeout=5000)

def isolate_calendar(page):
    # This isolated QA browser simulates a previously dismissed shop offer.
    # The production popup and cookie-consent behavior are unchanged.
    page.add_init_script("sessionStorage.setItem('imperio:tshirt-offer-session:v2','closed')")

def wait_page(page,i):
    page.wait_for_function("(i)=>Math.abs(window.__icalendario.getProgress()-i)<0.0001",arg=i,timeout=10000)
    page.wait_for_timeout(120)
    state=page.evaluate("window.__icalendario.inspect()")
    assert state["ready"],state
    assert (state["lower"],state["upper"])==expected[i],(i,state)
    assert all(abs(c["duration"]-.8)<1e-5 for c in state["clips"]),state
    assert len(state["clips"])==4,state
    assert all(sum(abs(x) for x in h["origin"])<1e-6 for h in state["hinges"]),state
    return state

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe",headless=True,args=["--enable-webgl","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
    desktop=browser.new_page(viewport={"width":1440,"height":1000},reduced_motion="no-preference")
    isolate_calendar(desktop)
    errors=[]
    desktop.on("pageerror",lambda e: errors.append(str(e)))
    desktop.goto(url,wait_until="domcontentloaded",timeout=60000)
    reject_cookies(desktop)
    desktop.wait_for_function("document.querySelector('#ical')?.dataset.model==='ready'",timeout=60000)
    wait_page(desktop,0)
    desktop.screenshot(path=str(out/"astro-v04-portada.png"))
    desktop.locator("#ical-enter").click()
    wait_page(desktop,1)
    desktop.screenshot(path=str(out/"astro-v04-enero.png"))
    desktop.locator("#ical-next").click()
    wait_page(desktop,2)
    desktop.screenshot(path=str(out/"astro-v04-febrero.png"))
    desktop.locator("#ical-book").focus()
    desktop.keyboard.press("ArrowRight")
    wait_page(desktop,3)
    desktop.screenshot(path=str(out/"astro-v04-marzo.png"))
    desktop.locator("#ical-next").click()
    wait_page(desktop,4)
    desktop.locator("#ical-final-reserve").wait_for(state="visible")
    desktop.screenshot(path=str(out/"astro-v04-reserva.png"))
    desktop.locator("#ical-final-reserve button").click()
    desktop.locator("#ical-modal").wait_for(state="visible")
    desktop.keyboard.press("Escape")
    assert not desktop.locator("#ical-modal").is_visible()
    desktop.locator("#ical-prev").click()
    wait_page(desktop,3)
    desktop.locator('#ical-thumbs button').nth(1).click()
    wait_page(desktop,1)
    desktop.locator('#ical-thumbs button').nth(0).click()
    wait_page(desktop,0)
    # reservation is still available on landing, no submission.
    desktop.locator("#ical-reserve-cta").click()
    desktop.locator("#ical-modal").wait_for(state="visible")
    desktop.keyboard.press("Escape")
    assert not desktop.locator("#ical-modal").is_visible()
    print("Desktop OK: portada > enero > febrero > marzo > reserva; arrows, keyboard, thumbnails and modal. Errors:",errors)
    assert not errors,errors
    mobile=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,device_scale_factor=2,reduced_motion="reduce")
    isolate_calendar(mobile)
    mobile_errors=[]
    mobile.on("pageerror",lambda e:mobile_errors.append(str(e)))
    mobile.goto(url,wait_until="domcontentloaded",timeout=60000)
    reject_cookies(mobile)
    mobile.wait_for_function("document.querySelector('#ical')?.dataset.model==='ready'",timeout=60000)
    wait_page(mobile,0)
    mobile.locator("#ical-enter").tap()
    wait_page(mobile,1)
    mobile.locator("#ical-thumbs button").nth(2).tap()
    wait_page(mobile,2)
    mobile.screenshot(path=str(out/"astro-v04-mobile-febrero.png"))
    assert not mobile_errors,mobile_errors
    print("Mobile OK: tap, thumbnails, reduced-motion and visible February.")
    fallback=browser.new_page(viewport={"width":1000,"height":800},reduced_motion="reduce")
    isolate_calendar(fallback)
    fallback.route("**/calendario-2027-web-v04.glb*",lambda r:r.abort())
    fallback.goto(url,wait_until="domcontentloaded",timeout=60000)
    reject_cookies(fallback)
    fallback.wait_for_function("document.querySelector('#ical')?.dataset.model==='fallback'",timeout=60000)
    fallback.locator("#ical-enter").click()
    fallback.locator("#ical-fallback").wait_for(state="visible",timeout=10000)
    assert fallback.locator("#ical-fallback img").count()==2
    fallback.locator("#ical-thumbs button").nth(3).click()
    assert fallback.locator("#ical-fallback img").count()==2
    assert "marzo-calendario" in fallback.locator("#ical-fallback img").nth(1).get_attribute("src")
    print("Fallback OK: page images and navigation remain available when GLB fails.")
    browser.close()

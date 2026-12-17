"""Browser QA for the local calendar route. No actual reservations are submitted."""
from pathlib import Path
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout
import os
import json
from time import monotonic

url=os.getenv("CALENDAR_TEST_URL","http://127.0.0.1:4331/calendario")
out=Path(os.getenv("CALENDAR_TEST_OUTPUT",str(Path.home()/"Desktop/SOFTWARE/IMPERIO E/CALENDARIO/CALENDARIO WEB/MODELO GLB")))
out.mkdir(parents=True,exist_ok=True)
expected=[("Cover_Sup",None),("Enero_Calendario","Enero_Lamina"),("Febrero_Calendario","Febrero_Lamina"),("Marzo_Calendario","Marzo_Lamina"),("Reserva_Base","Reserva_Reverso")]

def reject_cookies(page):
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

    page.add_init_script("""
        window.blockedBlobs = [];
        document.addEventListener('securitypolicyviolation', event => {
            if (event.blockedURI.startsWith('blob')) window.blockedBlobs.push(event.effectiveDirective);
        });
    """)
    # Astro dev doesn't set the CSP that Vercel sends in production.
    if url.startswith(("http://127.0.0.1:", "http://localhost:")):
        config=json.loads((Path(__file__).resolve().parents[1]/"vercel.json").read_text(encoding="utf-8-sig"))
        policy=next(h["value"] for group in config["headers"] if group["source"]=="/(.*)"
                    for h in group["headers"] if h["key"]=="Content-Security-Policy")
        def serve_with_csp(route):
            response=route.fetch()
            route.fulfill(response=response,headers={**response.headers,"content-security-policy":policy})
        page.route(url,serve_with_csp)

def wait_until(page,expr,arg=None,timeout=10000):
    # Poll from Python so Chrome doesn't need unsafe-eval under the live CSP.
    until=monotonic()+timeout/1000
    while not page.evaluate(expr,arg):
        if monotonic()>until:
            raise TimeoutError(expr,page.evaluate("document.querySelector('#ical')?.dataset.model"))
        page.wait_for_timeout(70)

def wait_page(page,i):
    wait_until(page,"(i)=>Math.abs(window.__icalendario.getProgress()-i)<0.0001",arg=i,timeout=10000)
    page.wait_for_timeout(120)
    state=page.evaluate("window.__icalendario.inspect()")
    assert state["ready"],state
    assert page.evaluate("window.blockedBlobs")==[]
    assert (state["lower"],state["upper"])==expected[i],(i,state)
    assert all(abs(c["duration"]-.8)<1e-5 for c in state["clips"]),state
    assert len(state["clips"])==4,state
    assert all(sum(abs(x) for x in h["origin"])<1e-6 for h in state["hinges"]),state
    return state

def check_folds(page):
    # Hold the page edge-on. Its old upper image and the next lower page must
    # both be exposed. Only the active hinge should be halfway through its turn.
    for direction in (1,-1):
        for i in (range(4) if direction==1 else reversed(range(4))):
            page.locator("#ical-stage").evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
            rect=page.locator("#ical-stage").bounding_box()
            x=rect["x"]+rect["width"]/2
            span=min(page.viewport_size["height"],round(rect["height"]))
            y=rect["y"]+rect["height"]/2+direction*span*.35
            page.mouse.move(x,y)
            page.mouse.down()
            page.mouse.move(x,y-direction*span*.325)
            state=page.evaluate("window.__icalendario.inspect()")
            assert abs(state["progress"]-i-.5)<.005,state
            assert (state["lower"],state["upper"])==(expected[i+1][0],expected[i][1]),state
            for j,h in enumerate(state["hinges"]):
                angle=1 if j<i else .5**.5 if j==i else 0
                assert abs(abs(h["angle"])-angle)<.01,state
            if direction==1:
                page.screenshot(path=str(out/f"fold-{i}.png"))
            # A long stroke beyond the stage must not start a second turn.
            page.mouse.move(x,y-direction*span*1.05)
            page.mouse.up()
            wait_page(page,i+1 if direction==1 else i)
    print("All four folds OK in both directions, including overshoot.")

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe",headless=True,args=["--enable-webgl","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
    desktop=browser.new_page(viewport={"width":1440,"height":1000},reduced_motion="no-preference")
    isolate_calendar(desktop)
    errors=[]
    desktop.on("pageerror",lambda e: errors.append(str(e)))
    desktop.goto(url,wait_until="domcontentloaded",timeout=60000)
    wait_until(desktop,"document.querySelector('#ical')?.dataset.model==='ready'",timeout=240000)
    reject_cookies(desktop)
    wait_page(desktop,0)
    desktop.screenshot(path=str(out/"astro-v04-portada.png"),full_page=True)
    desktop.locator("#ical-enter").click()
    wait_page(desktop,1)
    assert abs(desktop.evaluate("__icalendario.getScale()")-2)<.01
    zoom_in=desktop.locator("#ical-zoom-in")
    zoom_in.click(click_count=5, delay=40)
    assert abs(desktop.evaluate("__icalendario.inspect().zoom")-2)<.001
    assert zoom_in.is_disabled()
    desktop.locator("#ical-zoom-reset").click()
    assert abs(desktop.evaluate("__icalendario.inspect().zoom")-1)<.001
    desktop.screenshot(path=str(out/"astro-v04-enero.png"),full_page=True)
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
    check_folds(desktop)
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
    wait_until(mobile,"document.querySelector('#ical')?.dataset.model==='ready'",timeout=240000)
    reject_cookies(mobile)
    wait_page(mobile,0)
    mobile.locator("#ical-enter").tap()
    wait_page(mobile,1)
    mobile.locator("#ical-thumbs button").nth(2).tap()
    wait_page(mobile,2)
    mobile.screenshot(path=str(out/"astro-v04-mobile-febrero.png"))
    assert mobile.evaluate("document.documentElement.scrollWidth<=innerWidth")
    mobile.emulate_media(reduced_motion="no-preference")
    touch=mobile.context.new_cdp_session(mobile)
    for start,end,goal in [(560,255,3),(255,560,2)]:
        for event,y in [("touchStart",start),("touchMove",(start+end)/2),("touchMove",end),("touchEnd",None)]:
            touch.send("Input.dispatchTouchEvent",{"type":event,"touchPoints":[] if y is None else [{"x":195,"y":y}]})
            if y==(start+end)/2:
                wait_until(mobile,"() => Math.abs(__icalendario.getProgress()-2.5)<.2",timeout=3000)
                mobile.screenshot(path=str(out/f"mobile-fold-{goal}.png"))
        wait_page(mobile,goal)
    assert not mobile_errors,mobile_errors
    print("Mobile OK: tap, thumbnails, reduced-motion and visible February.")
    fallback=browser.new_page(viewport={"width":1000,"height":800},reduced_motion="reduce")
    isolate_calendar(fallback)
    fallback.route("**/calendario-2027-web-v04.glb*",lambda r:r.abort())
    fallback.goto(url,wait_until="domcontentloaded",timeout=60000)
    wait_until(fallback,"document.querySelector('#ical')?.dataset.model==='fallback'",timeout=240000)
    reject_cookies(fallback)
    fallback.locator("#ical-enter").click()
    fallback.locator("#ical-fallback").wait_for(state="visible",timeout=10000)
    assert fallback.locator("#ical-fallback img").count()==2
    fallback.locator("#ical-thumbs button").nth(3).click()
    assert fallback.locator("#ical-fallback img").count()==2
    assert "marzo-calendario" in fallback.locator("#ical-fallback img").nth(1).get_attribute("src")
    print("Fallback OK: page images and navigation remain available when GLB fails.")
    browser.close()

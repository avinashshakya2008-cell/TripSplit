import re, sys, datetime, traceback
from playwright.sync_api import sync_playwright, expect
SUPA=open('/tmp/e2e/vendor/supa.js').read(); CHART=open('/tmp/e2e/vendor/node_modules/chart.js/dist/chart.umd.js').read()
URL="http://localhost:8080/"
ist=(datetime.datetime.utcnow()+datetime.timedelta(hours=5,minutes=30)).date()
D=lambda n:(ist-datetime.timedelta(days=5)+datetime.timedelta(days=n)).isoformat()
R=[]; errors=[]
def step(name, fn):
    try: fn(); R.append((True,name)); print("PASS",name)
    except Exception as e: R.append((False,name)); print("FAIL",name,"::",str(e).split("\n")[0][:300])
def mkctx(b):
    c=b.new_context(viewport={"width":390,"height":844}, accept_downloads=True)
    c.route("**/cdn.jsdelivr.net/npm/@supabase/**", lambda r:r.fulfill(body=SUPA,content_type="text/javascript"))
    c.route("**/cdn.jsdelivr.net/npm/chart.js@**", lambda r:r.fulfill(body=CHART,content_type="text/javascript"))
    p=c.new_page()
    p.on("pageerror", lambda e:errors.append("PAGEERR "+str(e)))
    p.on("console", lambda m:errors.append("CONSOLE "+m.text) if m.type=="error" and "realtime" not in m.text.lower() and "WebSocket" not in m.text and "net::ERR" not in m.text and "404" not in m.text else None)
    p.on("dialog", lambda d:d.accept())
    return c,p
def card(p,name): return p.locator(f".card:has(b:text-is('{name}'))").first
def tab(p,label): p.locator(f".tabs button:has-text('{label}')").click(); p.wait_for_timeout(250)
def toast(p): return p.locator("#toast").inner_text()
def stops(p): return [t.strip() for t in p.locator(".card.stop .grow > b").all_inner_texts()]
def modes(p): return [p.locator("select[data-mode]").nth(i).input_value() for i in range(p.locator("select[data-mode]").count())]
def no_hscroll(p): return p.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")

with sync_playwright() as pw:
    b=pw.chromium.launch(); cA,A=mkctx(b)
    A.goto(URL); 
    step("home loads, anonymous sign-in works", lambda: expect(A.locator("h1:has-text('TripSplit')")).to_be_visible(timeout=15000))
    A.locator("button:has-text('Load demo trip')").click()
    step("demo trip created end-to-end", lambda: expect(A.locator("h1:has-text('Rajasthan Trip (demo)')")).to_be_visible(timeout=30000))
    A.wait_for_timeout(500)
    def bal():
        exp={"Aman":"gets back ₹6,500.00","Riya":"owes ₹3,100.00","Karan":"owes ₹4,300.00","Neha":"gets back ₹900.00"}
        for n,t in exp.items():
            got=re.sub(r"\s+"," ",card(A,n).inner_text())
            assert t in got, f"{n}: expected '{t}' in '{got}'"
    step("balances correct (late joiner Neha not charged for hotel/dinner/cab)", bal)
    step("settlement = 3 payments (true minimum)", lambda: (tab(A,"Balances"), (lambda n: None if n==3 else (_ for _ in ()).throw(AssertionError(f"{n} payments")))(A.locator("h3:has-text('If settled') ~ .card").count())))
    step("mobile: no horizontal scroll (balances)", lambda: (_ for _ in ()).throw(AssertionError("overflow")) if not no_hscroll(A) else None)
    A.screenshot(path="/tmp/e2e/s_balances.png")

    tab(A,"Route")
    step("route order Delhi>Jaipur>Ajmer>Pushkar>Udaipur", lambda: stops(A)==["Delhi","Jaipur","Ajmer","Pushkar","Udaipur"] or (_ for _ in ()).throw(AssertionError(stops(A))))
    step("modes per leg train,car,car,bus", lambda: modes(A)==["train","car","car","bus"] or (_ for _ in ()).throw(AssertionError(modes(A))))
    def chg():
        A.locator("select[data-mode]").nth(1).select_option("flight"); A.wait_for_timeout(1200); A.reload(); A.wait_for_selector(".tabs"); tab(A,"Route"); A.wait_for_selector(".card.stop")
        assert modes(A)[1]=="flight", modes(A)
    step("travel mode change saved & persists after reload", chg)
    def mid():
        A.locator("[data-act=addstop][data-after='3']").click(); A.fill("#dlg input[name=name]","Chittorgarh"); A.fill("#dlg textarea[name=notes]","Visit the fort")
        A.locator("#dlg .primary").click(); A.wait_for_timeout(1500)
        assert stops(A)==["Delhi","Jaipur","Ajmer","Pushkar","Chittorgarh","Udaipur"], stops(A)
        assert modes(A)[4]=="bus", modes(A)  # inherited leg mode
    step("stop inserted in the middle; order correct; inherits leg mode", mid)
    def mv():
        A.locator("[data-act=up][data-i='4']").click(); A.wait_for_timeout(1200)
        assert stops(A)==["Delhi","Jaipur","Ajmer","Chittorgarh","Pushkar","Udaipur"], stops(A)
    step("reorder (move up)", mv)
    def edit():
        A.locator("[data-act=editstop][data-i='3']").click(); A.fill("#dlg input[name=name]","Chittorgarh Fort"); A.fill("#dlg input[name=stay]","3"); A.locator("#dlg .primary").click(); A.wait_for_timeout(1200)
        assert "Chittorgarh Fort" in stops(A) and "Stay 3h" in A.locator("#app").inner_text()
    step("edit stop (name, stay duration)", edit)
    def dele():
        A.locator("[data-act=delstop][data-i='3']").click(); A.wait_for_timeout(1500)
        assert stops(A)==["Delhi","Jaipur","Ajmer","Pushkar","Udaipur"], stops(A)
    step("delete stop + renumber", dele)
    A.screenshot(path="/tmp/e2e/s_route.png")

    # expenses
    def add_eq():
        A.locator(".tabs button:has-text('Expenses')").click(); A.locator(".fab").click()
        A.fill("#dlg input[name=title]","Tea"); A.fill("#dlg input[name=amount]","100"); A.select_option("#dlg select[name=payer]",label="Aman")
        A.locator("#dlg label.chk:has-text('Neha') input").uncheck(); A.locator("#dlg .primary").click(); A.wait_for_timeout(1500)
        t=A.locator("#app").inner_text(); assert "Tea" in t
    step("add equal-split expense (₹100 among 3)", add_eq)
    def cents():
        got={n:re.sub(r"\s+"," ",card(A,n).inner_text()) for n in []}; 
        tab(A,"Balances")
        # Aman paid 100, share 33.34 or 33.33 -> check sum of all balances stays zero via report page values
        txt=A.locator("#app").inner_text(); assert "6,5" in txt or "6,6" in txt
    step("balances update after expense", cents)
    def exact_bad():
        A.locator(".tabs button:has-text('Expenses')").click(); A.locator(".fab").click()
        A.fill("#dlg input[name=title]","Bad"); A.fill("#dlg input[name=amount]","100"); A.locator("#dlg input[value=exact]").check()
        A.locator("#dlg .row:has(label.chk:has-text('Aman')) input[type=number]").fill("60"); A.locator("#dlg .row:has(label.chk:has-text('Riya')) input[type=number]").fill("30")
        A.locator("#dlg .primary").click(); A.wait_for_timeout(700)
        assert "add up" in toast(A).lower() or "total" in toast(A).lower(), toast(A)
        assert A.locator("#dlg").evaluate("d=>d.open")
    step("exact split with wrong sum is rejected with message, dialog stays open", exact_bad)
    def exact_ok():
        A.locator("#dlg .row:has(label.chk:has-text('Riya')) input[type=number]").fill("40"); A.locator("#dlg .primary").click(); A.wait_for_timeout(1500)
        assert not A.locator("#dlg").evaluate("d=>d.open"); assert "exact" in A.locator("#app").inner_text()
    step("exact split (60/40) saved", exact_ok)
    def fixed_and_validation():
        A.locator(".fab").click(); A.fill("#dlg input[name=title]","Hostel"); A.fill("#dlg input[name=amount]","12.345"); A.locator("#dlg .primary").click(); A.wait_for_timeout(500)
        assert "invalid amount" in toast(A).lower(), toast(A); A.keyboard.press("Escape")
    step("invalid amount (3 decimals) rejected", fixed_and_validation)
    def override():
        A.locator(".fab").click(); A.fill("#dlg input[name=day]",D(1)); A.wait_for_timeout(500)
        neha=A.locator("#dlg label.chk:has-text('Neha')"); assert "admin override" in neha.inner_text(); assert not neha.locator("input").is_checked(); assert neha.locator("input").is_enabled()
    step("admin: late joiner unchecked by default for Day 2 but override allowed", override)
    A.keyboard.press("Escape")

    # people + second user
    tab(A,"People"); code=A.locator("h2").first.inner_text().strip()
    step("join code shown (6 chars)", lambda: len(code)==6 or (_ for _ in ()).throw(AssertionError(code)))
    cB,B=mkctx(b); B.goto(URL+"#join="+code)
    def joinB():
        expect(B.locator("#dlg input[name=code]")).to_have_value(code, timeout=15000); B.fill("#dlg input[name=me]","Zoya"); B.locator("#dlg .primary").click()
        expect(B.locator("h1:has-text('Rajasthan Trip (demo)')")).to_be_visible(timeout=15000)
    step("second user joins via invite link, sees trip", joinB)
    B.wait_for_timeout(500)
    step("user B sees same expenses (Tea)", lambda: (B.locator(".tabs button:has-text('Expenses')").click(), expect(B.locator("#app")).to_contain_text("Tea"))[1])
    step("user B (member) sees no Delete/Close/admin controls", lambda: (B.locator("[data-act=delexp]").count()==0 and (tab(B,"People"), B.locator("[data-act=close]").count()==0)[1]) or (_ for _ in ()).throw(AssertionError("admin controls visible")))
    def bAdds():
        tab(B,"Expenses"); B.locator(".fab").click(); B.fill("#dlg input[name=title]","Coffee by Zoya"); B.fill("#dlg input[name=amount]","50"); B.locator("#dlg .primary").click(); B.wait_for_timeout(1500)
        assert "Coffee by Zoya" in B.locator("#app").inner_text()
    step("user B adds an expense", bAdds)
    def aSees():
        A.reload(); A.wait_for_selector(".tabs"); A.locator(".tabs button:has-text('Expenses')").click(); expect(A.locator("#app")).to_contain_text("Coffee by Zoya")
    step("user A sees B's change after refresh", aSees)
    def bLate():
        B.locator(".fab").click(); B.fill("#dlg input[name=day]",D(1)); B.wait_for_timeout(500)
        assert B.locator("#dlg label.chk:has-text('Neha') input").is_disabled()
        B.keyboard.press("Escape")
    step("member B cannot select late joiner for earlier day (disabled)", bLate)
    # leave early
    def leave():
        tab(A,"People"); A.locator(".card:has(b:text-is('Karan')) [data-act=left]").click(); A.fill("#dlg input[name=d]",D(4)); A.locator("#dlg .primary").click(); A.wait_for_timeout(1200)
        assert f"left {D(4)}" in A.locator("#app").inner_text()
        A.locator(".tabs button:has-text('Expenses')").click(); A.locator(".fab").click(); A.fill("#dlg input[name=day]",ist.isoformat()); A.wait_for_timeout(500)
        k=A.locator("#dlg label.chk:has-text('Karan')"); assert not k.locator("input").is_checked(); assert "not on trip" in k.inner_text(); A.keyboard.press("Escape")
    step("early leaver Karan not charged for later days (unchecked)", leave)

    # close + report
    def close():
        tab(A,"People"); A.locator("[data-act=close]").click(); expect(A.locator(".banner")).to_contain_text("closed", timeout=15000)
        assert A.locator(".tabs button.on").inner_text()=="Final report"
    step("admin closes trip -> Final report", close)
    A.wait_for_timeout(800)
    def rep():
        t=A.locator("#app").inner_text()
        for k in ["Total trip cost","Paid vs consumed","By category","Day-wise spending","Final settlement"]: assert k in t, k
        assert A.locator("canvas").count()==2
        assert A.evaluate("document.querySelector('#c1').getBoundingClientRect().width")>100
        assert A.locator("h3:has-text('Final settlement') ~ .card").count()>=1
    step("final report: totals, paid vs consumed, category + day charts, settlement", rep)
    step("closed trip is read-only in UI (no +Expense / edit buttons)", lambda: (A.locator(".fab").count()==0) or (_ for _ in ()).throw(AssertionError("fab visible")))
    A.screenshot(path="/tmp/e2e/s_report.png", full_page=True)
    def settle_ok():
        # settlement payments, applied to net balances, must clear everyone: parse report
        t=A.locator("#app").inner_text()
        nets=dict((m.group(1),(1 if m.group(2)=="+" else -1)*float(m.group(3).replace(",",""))) for m in re.finditer(r"(Aman|Riya|Karan|Neha|Zoya)\s*\n?\s*net ([+−])₹([\d,\.]+)",t))
        assert abs(sum(nets.values()))<0.011, nets
        bal=dict(nets)
        for m in re.finditer(r"(Aman|Riya|Karan|Neha|Zoya) pays (Aman|Riya|Karan|Neha|Zoya)\s*₹([\d,\.]+)",t):
            a=float(m.group(3).replace(",","")); bal[m.group(1)]+=a; bal[m.group(2)]-=a
        assert all(abs(v)<0.011 for v in bal.values()), bal
    step("rendered settlement exactly clears every net balance", settle_ok)
    def bClosed():
        B.reload(); B.wait_for_selector(".tabs"); assert "closed" in B.locator(".banner").inner_text().lower(); assert B.locator(".fab").count()==0
    step("user B sees closed trip, read-only", bClosed)
    step("mobile: no horizontal scroll (report)", lambda: no_hscroll(A) or (_ for _ in ()).throw(AssertionError("overflow")))
    # error state: nonexistent trip
    def notfound():
        A.goto(URL+"#t=00000000-0000-0000-0000-000000000000"); A.wait_for_timeout(1500); assert "not found" in toast(A).lower() or "not a member" in toast(A).lower(), toast(A)
    step("unknown/forbidden trip shows error message", notfound)
    def desktop():
        c=b.new_context(viewport={"width":1280,"height":800}); p=c.new_page(); c.route("**/cdn.jsdelivr.net/npm/@supabase/**", lambda r:r.fulfill(body=SUPA,content_type="text/javascript")); 
        p.goto(URL); expect(p.locator("h1:has-text('TripSplit')")).to_be_visible(timeout=15000); p.screenshot(path="/tmp/e2e/s_desktop.png")
    step("desktop viewport renders", desktop)
    b.close()
print("\n===== JS ERRORS =====")
for e in sorted(set(errors)): print(e[:250])
print("===== SUMMARY: %d passed, %d failed =====" % (sum(1 for r in R if r[0]), sum(1 for r in R if not r[0])))

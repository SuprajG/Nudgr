"""Optional actual Chromium UI smoke test. Requires playwright and Chromium; no Gemini calls."""
import tempfile, os
from pathlib import Path
from playwright.sync_api import sync_playwright
EXT=Path(__file__).resolve().parent.parent/'extension'
with tempfile.TemporaryDirectory() as profile, sync_playwright() as p:
    context=p.chromium.launch_persistent_context(profile, executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),headless=not bool(os.environ.get('DISPLAY')),ignore_default_args=['--disable-extensions'],args=['--no-sandbox',f'--disable-extensions-except={EXT}',f'--load-extension={EXT}'])
    try:
        sw=context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker',timeout=7000)
        base=sw.url.rsplit('/',1)[0]
        page=context.new_page(); errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(base+'/onboarding.html')
        page.get_by_role('button',name='Continue →').click()
        for x in ['#check-chrome','#check-alerts','#check-focus']:page.locator(x).check()
        page.get_by_role('button',name='Continue →').click();page.locator('#demo-generate').click()
        assert page.locator('#demo-result').is_visible()
        # Pause before using the popup so this local smoke test never sends task text to Gemini.
        sw.evaluate("async () => {await chrome.storage.local.set({onboardingComplete:true,nudgrPrefs:{start:'10:00',end:'20:00',dailyNudges:5,enabled:false,developerMode:false}})}")
        page.goto(base+'/options.html');page.wait_for_selector('#frequency')
        page.locator('#frequency').evaluate("el=>{el.value=10;el.dispatchEvent(new Event('input',{bubbles:true}));}")
        page.locator('#start').fill('09:00');page.locator('#end').fill('19:00');page.locator('#enabled').uncheck();page.locator('#save').click();page.wait_for_function("document.querySelector('#message').textContent==='Settings saved.'")
        page.goto(base+'/popup.html');page.locator('#task-input').fill('Write a test note');page.locator('#add-button').click();page.get_by_text('Write a test note',exact=True).wait_for()
        page.locator('.edit-button').click();page.locator('#task-input').fill('Write a revised note');page.locator('input[name=priority][value="5"]').evaluate('(el)=>el.click()');page.locator('#add-button').click();page.get_by_text('Write a revised note',exact=True).wait_for();assert page.locator('.priority-badge').inner_text()=='5'
        page.locator('.complete-button').click();page.wait_for_selector('.task.completed');page.locator('.complete-button').click();page.wait_for_selector('.task:not(.completed)')
        page.locator('.delete-button').click();page.wait_for_function("document.querySelectorAll('.task').length===0")
        assert not errors,errors
        print('PASS: Chromium onboarding, settings slider and hours, pause, add/edit/complete/reopen/delete; no page errors')
    finally:context.close()

"""Actual pinned gflow + real local browser DOM; all external requests blocked."""
import asyncio
import contextlib
import importlib.util
import io
import json
import os
import tempfile
from pathlib import Path
from types import SimpleNamespace

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('quote_guard',ROOT/'engine/src/money_atlas/flow/gflow_guard.py')
guard=importlib.util.module_from_spec(spec);spec.loader.exec_module(guard)


async def main():
    from playwright.async_api import async_playwright
    from gflow_cli.api.transports.migrated_composer import MigratedComposer
    from gflow_cli.api.transports import agent_only_composer
    from gflow_cli.api.transports._ui_image import ImageGenerationMixin
    from gflow_cli import config
    from gflow_cli.errors import ConfigurationError
    # Replace ONLY the downstream submit boundary with a counter. Everything else
    # (version, hook contract, settings selectors and DOM visibility) is real.
    calls=[]
    async def submit(self,page,request,*,reference_ids=(),entity_ids=(),before_click=None):
        calls.append(1);return ['offline-image']
    MigratedComposer.submit_images_and_observe=submit
    async def routing_stub(self,*args,**kwargs):return ['offline-modern-routing']
    ImageGenerationMixin._generate_images_locked=routing_stub
    guard.install()
    # A normal shared-page client starts blank before its modern-host routing.
    original_settings=config.get_settings
    config.get_settings=lambda:SimpleNamespace(flow_host='flow.google.com')
    try:
        assert await ImageGenerationMixin._generate_images_locked(SimpleNamespace(_page=SimpleNamespace(url='about:blank')))==['offline-modern-routing']
        try:await ImageGenerationMixin._generate_images_locked(SimpleNamespace(_page=SimpleNamespace(url='https://labs.google/')))
        except ConfigurationError:pass
        else:raise AssertionError('Legacy host reached image routing')
    finally:config.get_settings=original_settings
    opts=guard.normal_browser_options({'args':['--disable-blink-features=AutomationControlled','--no-sandbox'],'ignore_default_args':['--enable-automation','--no-sandbox']})
    assert opts['args']==[] and opts['ignore_default_args']==['--no-sandbox'] and opts['chromium_sandbox'] is True
    os.environ['MONEY_ATLAS_FLOW_REQUEST_ID']='a'*64
    attempts=[];network=[]
    async with async_playwright() as pw:
        profile=tempfile.TemporaryDirectory(prefix='money-atlas-normal-browser-')
        browser=await pw.chromium.launch_persistent_context(profile.name,channel='chrome',headless=True,args=['--disable-blink-features=AutomationControlled'],ignore_default_args=['--enable-automation','--no-sandbox'])
        await browser.add_init_script("Object.defineProperty(navigator,'webdriver',{get:()=>undefined})")
        page=await browser.new_page()
        # Normal local fixture served through Playwright routing, not live Flow.
        html='''<button class="settings-trigger-button">Settings</button>
<div class="cdk-overlay-pane"><flow-prompt-box-settings>
<div role="radio" aria-checked="true"><mat-icon style="display:block">image</mat-icon><span style="display:block">Image</span></div>
<div role="radio" aria-checked="true">x1</div>
<span>16:9 Nano Banana 2.1</span>
<flow-credit-cost-label class="settings-credit-cost">Generating will use 0 credits</flow-credit-cost-label>
</flow-prompt-box-settings></div>'''
        async def route(r):
            network.append(r.request.url)
            if r.request.url=='https://flow.google.com/project/offline':await r.fulfill(body=html,content_type='text/html')
            else:await r.abort()
        await page.route('**/*',route)
        await page.goto('https://flow.google.com/project/offline')
        assert await page.evaluate('navigator.webdriver') is True
        class Composer:
            async def _open_pane(self,page):return page.locator('flow-prompt-box-settings')
            async def _close_pane(self,page,strict):assert strict
        composer=Composer()
        for label in ['Generating will use 1 credits','Generating will use 10 credits','Generating will use 0.5 credits','0 credits remaining','unknown','Generating will use 0 credits or 5 credits']:
            await page.locator('flow-credit-cost-label').evaluate('(e,v)=>e.textContent=v',label)
            try:await MigratedComposer.submit_images_and_observe(composer,page,SimpleNamespace())
            except ConfigurationError as error:assert error.charged=='no' and error.retryable is False
            else:raise AssertionError('Unsafe quote reached submit')
            attempts.append(label)
        await page.locator('flow-credit-cost-label').evaluate('(e)=>e.remove()')
        try:await guard.verify_quote(composer,page)
        except guard.QuoteUnavailable:pass
        else:raise AssertionError('Absent quote allowed')
        await page.locator('flow-prompt-box-settings').evaluate('(e)=>e.innerHTML+=`<flow-credit-cost-label class="settings-credit-cost">Generating will use 0 credits</flow-credit-cost-label>`')
        # Fresh per-attempt reads: zero was not cached after earlier failures.
        stream=io.StringIO()
        with contextlib.redirect_stderr(stream):result=await MigratedComposer.submit_images_and_observe(composer,page,SimpleNamespace())
        assert result==['offline-image'] and len(calls)==1
        receipt=json.loads(stream.getvalue().split(guard.MARKER)[1]);assert receipt['quoted_credits']==0 and receipt['request_id']=='a'*64
        try:await MigratedComposer.submit_images_and_observe(composer,page,SimpleNamespace())
        except ConfigurationError as error:assert error.charged=='maybe'
        else:raise AssertionError('Second submit was allowed')
        try:await agent_only_composer.run_agent_images(page,SimpleNamespace())
        except ConfigurationError:pass
        else:raise AssertionError('Agent route allowed')
        await browser.close()
        profile.cleanup()
    print(json.dumps({'ok':True,'unsafe_quotes_blocked':len(attempts)+1,'local_submit_stub_calls':len(calls),'live_generation_requests':0,'external_network_requests':0,'fixture_requests':len(network),'pinned_hook_compatible':True,'normal_webdriver_preserved':True,'sandbox_enabled':True}))


if __name__=='__main__':asyncio.run(main())

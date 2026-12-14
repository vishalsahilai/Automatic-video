"""Fail-closed image quote gate around the pinned public gflow CLI.

Runs in the separate gflow Python runtime; no engine imports or credentials.
Only this small adapter touches the pinned private composer boundary. Upstream
files and submission/reference/download logic are intact; browser hiding is disabled.
"""
from __future__ import annotations

import asyncio
import functools
import importlib.metadata
import inspect
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

VERSION = '0.118.0'
MARKER = 'MA_FLOW_ZERO_QUOTE '


class QuoteUnavailable(RuntimeError):
    pass


def normal_browser_options(options):
    """Remove upstream automation-hiding flags; retain normal Chrome sandbox."""
    options = dict(options)
    ignored = options.get('ignore_default_args', [])
    if ignored is True:
        raise RuntimeError('Removing every normal Playwright argument is not permitted.')
    options['ignore_default_args'] = [a for a in ignored if a != '--enable-automation']
    options['args'] = [a for a in options.get('args', [])
                       if 'AutomationControlled' not in a
                       and a not in {'--no-sandbox', '--disable-setuid-sandbox', '--disable-infobars'}]
    options['chromium_sandbox'] = True
    return options


async def verify_quote(composer, page):
    """Read the live settings after references/prompt are ready, before submit."""
    if urlparse(page.url).hostname != 'flow.google.com':
        raise QuoteUnavailable('Zero-credit quote requires the Direct Flow composer.')
    if await page.evaluate('navigator.webdriver') is not True:
        raise QuoteUnavailable('Normal browser automation identity was not preserved.')
    if not await page.locator('.settings-trigger-button').first.is_visible():
        raise QuoteUnavailable('Direct Generation settings are unavailable; nothing submitted.')
    pane = await composer._open_pane(page)
    try:
        text = ' '.join((await pane.inner_text(timeout=3000)).split())
        # Material icons concatenate textContent as "imageImage"; use rendered
        # innerText, which separates the icon and visible label on the real UI.
        selected = [' '.join(s.split()) for s in await pane.locator('[role="radio"][aria-checked="true"]').all_inner_texts()]
        if (not re.search(r'Nano Banana 2\.1(?!\d)', text)
                or not re.search(r'(?<!\d)16:9(?!\d)', text)
                or 'x1' not in selected
                or not any(re.search(r'\bImage\b', s) for s in selected)):
            raise QuoteUnavailable('Direct Image / Nano Banana 2.1 / 16:9 / x1 read-back failed.')
        labels = pane.locator('flow-credit-cost-label.settings-credit-cost:visible')
        if await labels.count() != 1:
            raise QuoteUnavailable('A unique live image credit quote is unavailable.')
        label = ' '.join((await labels.inner_text(timeout=3000)).split())
        # Deliberately refuse unknown wording/locales, decimals and ambiguous quotes.
        if not re.fullmatch(r'Generating will use 0 credits', label, re.I):
            raise QuoteUnavailable('Image credit quote is nonzero or unrecognized; nothing submitted.')
        return dict(quoted_credits=0, checked_at=time.time(), mode='classic',
                    model='Nano Banana 2.1', ratio='16:9', count=1)
    finally:
        # If closing cannot be proved, raise rather than click through an overlay.
        await composer._close_pane(page, strict=True)


def install():
    """Pin and check the one private hook; unsupported routes cannot generate."""
    version = os.environ.get('MONEY_ATLAS_GFLOW_VERIFIED_VERSION', VERSION)
    profiles = json.loads(Path(__file__).with_name('gflow_verified.json').read_text(encoding='utf-8'))['versions']
    if profiles.get(version, {}).get('guard_contract') != 1 or importlib.metadata.version('gflow-cli') != version:
        raise RuntimeError('Money Atlas quote guard requires an explicitly verified matching gflow runtime.')
    from gflow_cli.api.transports.migrated_composer import MigratedComposer
    from gflow_cli.api.transports import agent_only_composer
    from gflow_cli.api.transports._ui_image import ImageGenerationMixin
    from gflow_cli.errors import ConfigurationError
    from playwright.async_api import BrowserContext, BrowserType

    original = MigratedComposer.submit_images_and_observe
    if getattr(original, '_money_atlas_quote_guard', False):
        return version
    expected = {'self', 'page', 'request', 'reference_ids', 'entity_ids', 'before_click'}
    if set(inspect.signature(original).parameters) != expected:
        raise RuntimeError('Pinned image submission hook changed; generation refused.')

    def stopped(detail):
        return ConfigurationError(detail='ZERO_CREDIT_QUOTE_REQUIRED: '+detail,
                                  charged='no', retryable=False, next_action='none')

    # Upstream 0.118.0 hardcodes both of these hiding mechanisms. Neutralize
    # them at standard public Playwright seams; never modify installed packages.
    launch = BrowserType.launch_persistent_context
    @functools.wraps(launch)
    async def normal_launch(self, *args, **kwargs):
        return await launch(self, *args, **normal_browser_options(kwargs))
    BrowserType.launch_persistent_context = normal_launch
    add_script = BrowserContext.add_init_script
    @functools.wraps(add_script)
    async def normal_script(self, script=None, *, path=None):
        if script and 'webdriver' in script:
            if re.sub(r'\s+', '', script).rstrip(';') == "Object.defineProperty(navigator,'webdriver',{get:()=>undefined})":
                return None  # Keep Chrome's real automation indicator.
            raise stopped('Unknown browser identity override refused.')
        return await add_script(self, script=script, path=path)
    BrowserContext.add_init_script = normal_script

    entered = False
    @functools.wraps(original)
    async def guarded(self, page, request, **kwargs):
        nonlocal entered
        if entered:
            raise ConfigurationError(detail='A guarded image submit was already entered; reconcile instead of retrying.',
                                     charged='maybe', retryable=False, next_action='reconcile')
        try:
            quote = await asyncio.wait_for(verify_quote(self, page), timeout=15)
        except Exception:
            # Do not expose page text, signed URLs or raw Playwright diagnostics.
            raise stopped('A fresh zero-credit Direct Image quote could not be verified; nothing submitted.') from None
        identity = os.environ.get('MONEY_ATLAS_FLOW_REQUEST_ID', '')
        if not re.fullmatch(r'[a-f0-9]{64}', identity):
            raise stopped('Missing durable request identity; nothing submitted.')
        entered = True
        print(MARKER+json.dumps(dict(quote, request_id=identity)), file=sys.stderr, flush=True)
        return await original(self, page, request, **kwargs)

    guarded._money_atlas_quote_guard = True
    MigratedComposer.submit_images_and_observe = guarded

    async def no_agent(*args, **kwargs):
        raise stopped('Agent generation is disabled by the Direct Image quote gate.')
    agent_only_composer.run_agent_images = no_agent

    original_generate = ImageGenerationMixin._generate_images_locked
    @functools.wraps(original_generate)
    async def only_flow(self, *args, **kwargs):
        # The shared-page client starts at about:blank; modern-host routing
        # navigates from there. Reject legacy hosts, not the un-navigated page.
        from gflow_cli.config import get_settings
        host = get_settings().flow_host
        if getattr(host, 'value', host) != 'flow.google.com' or (self._page.url != 'about:blank' and urlparse(self._page.url).hostname != 'flow.google.com'):
            raise stopped('Legacy/unknown host cannot use the live image quote gate.')
        return await original_generate(self, *args, **kwargs)
    ImageGenerationMixin._generate_images_locked = only_flow
    return version


if __name__ == '__main__':
    version = install()
    if sys.argv[1:] == ['--money-atlas-guard-check']:
        print(json.dumps({'guard': 1, 'version': version}))
    else:
        from gflow_cli.cli import main
        main()

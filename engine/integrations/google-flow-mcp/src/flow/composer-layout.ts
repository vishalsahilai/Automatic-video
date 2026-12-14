import type { Locator, Page } from 'playwright-core';
import { FlowError } from '../lib/errors.js';
import { label } from './labels.js';
import { assertLoggedIn } from './project.js';

export function editableComposer(page: Page): Locator {
  return page.locator('[contenteditable="true"]:visible:not([aria-label="Search"]), textarea:visible:not([aria-label="Search"])').first();
}

const historyButton = (page: Page): Locator => page.getByRole('button', { name: label('sessionHistory') }).filter({ visible: true }).first();
const directNewSession = (page: Page): Locator => page.getByRole('button', { name: label('newSession', 'exact') }).filter({ visible: true }).first();
const sidePanelButton = (page: Page): Locator => page.getByRole('button', { name: /^Use side panel$/i }).filter({ visible: true }).first();
const settingsButton = (page: Page): Locator => page.getByRole('button', { name: label('agentSettings', 'exact') }).filter({ visible: true }).first();

export async function waitForComposer(page: Page, timeout = 45_000): Promise<void> {
  if (/\/404(?:[/?]|$)/.test(page.url()) || await page.getByText(/^Project not found\.$/).isVisible().catch(()=>false)) throw new FlowError('PROJECT_NOT_FOUND','Selected Flow project is unavailable; no composer exists on the error page.');
  await editableComposer(page).waitFor({ state: 'visible', timeout });
  await page.getByRole('button', { name: /^(?:Start generation|Send|전송)$/i }).or(page.locator('button').filter({ hasText: 'arrow_forward' })).filter({ visible: true }).first().waitFor({ state: 'visible', timeout });
  assertLoggedIn(page);
}

// Both entry layouts are recognized. Inline is normalized to the side panel only
// when session-history controls are needed; no blind reload or timing delay.
export async function prepareAgentComposer(page: Page, freshSession: boolean): Promise<{ entryLayout: string; sessionCreated: boolean }> {
  await waitForComposer(page);
  const toggle = page.getByRole('button', { name: /^Flow Agent$/i }).filter({ visible: true }).first();
  await settingsButton(page).or(toggle).first().waitFor({ state: 'visible', timeout: 15_000 });
  if (!(await settingsButton(page).isVisible())) {
    const off = (await toggle.getAttribute('aria-pressed')) === 'false' || /spark_off/.test(await toggle.innerText());
    if (off) await toggle.click();
    await settingsButton(page).waitFor({ state: 'visible', timeout: 15_000 });
  }
  const onboarding = page.getByRole('button', { name: /^Got it, dismiss onboarding message$/i });
  if (await onboarding.isVisible()) {
    await onboarding.click();
    await onboarding.waitFor({ state: 'hidden' });
  }
  await sidePanelButton(page).or(historyButton(page)).or(directNewSession(page)).first().waitFor({ state: 'visible', timeout: 15_000 });
  const entryLayout = await sidePanelButton(page).isVisible() ? 'inline' : 'side-panel';
  if (!freshSession) return { entryLayout, sessionCreated: false };
  if (await page.locator('button:visible').filter({ hasText: /^stop$/ }).count()) {
    throw new FlowError('BUSY', 'An existing Flow Agent request is still running; no new session started');
  }
  if (entryLayout === 'inline' && !(await historyButton(page).isVisible()) && !(await directNewSession(page).isVisible())) {
    await sidePanelButton(page).click();
    await historyButton(page).or(directNewSession(page)).first().waitFor({ state: 'visible', timeout: 15_000 });
  }
  if (await directNewSession(page).isVisible()) {
    await directNewSession(page).click();
  } else {
    await historyButton(page).click();
    const item = page.getByText(label('newSession', 'exact')).filter({ visible: true }).first();
    await item.waitFor({ state: 'visible', timeout: 15_000 });
    await item.click();
  }
  await waitForComposer(page, 15_000);
  // Flow can retain an unsent draft when switching sessions. This session was
  // explicitly created for this request, so clear its text through the editor UI.
  await editableComposer(page).fill('');
  await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLElement>('[contenteditable="true"], textarea')).some((el) => el.getBoundingClientRect().width > 0 && ((el as HTMLTextAreaElement).value ?? el.innerText).trim() === ''), undefined, { timeout: 15_000 });
  return { entryLayout, sessionCreated: true };
}

// Scope attachments to the actual composer ancestors, not the rightmost 25%
// of the viewport. This covers centered inline and docked composers alike.
export async function composerAttachments(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const visible = (el: Element): boolean => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
    const input = Array.from(document.querySelectorAll<HTMLElement>('[contenteditable="true"], textarea')).find(visible);
    if (!input) return [];
    let container: Element = input.parentElement ?? input;
    for (let node = input.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.querySelector('flow-image-tile, flow-video-tile, [aria-label="Account details"], input[aria-label="Editable text"]')) break;
      const buttons = Array.from(node.querySelectorAll('button')).filter(visible);
      const attach = buttons.some((b) => /prompt box|소재 추가/i.test(b.getAttribute('aria-label') ?? ''));
      const send = buttons.some((b) => /arrow_forward|^stop$/.test(b.textContent?.trim() ?? '') || /Start generation|Send/.test(b.getAttribute('aria-label') ?? ''));
      if (attach && send) { container = node; break; }
    }
    return Array.from(container.querySelectorAll<HTMLImageElement>('img')).filter((img) => {
      const rect = img.getBoundingClientRect(); const url = img.currentSrc || img.src;
      return visible(img) && rect.width > 24 && rect.height > 24 && !/zero_states|\/website\/flow\/|\.svg(?:\?|$)/.test(url);
    }).map((img) => img.currentSrc || img.src);
  });
}

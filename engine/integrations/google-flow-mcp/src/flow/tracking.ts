import type { Page } from 'playwright-core';
import type { Job } from './jobs.js';
import { FlowError } from '../lib/errors.js';

export const normalizeTurn = (text: string): string => text.replace(/\s+/g, ' ').trim();
export const requestMarker = (id: string): string => `[Money Atlas request ${id}; tracking only, never draw this identifier.]`;

export async function sessionTitle(page: Page): Promise<string> {
  return page.evaluate(() => {
    const button = Array.from(document.querySelectorAll('button')).find(b => /session history/i.test(b.getAttribute('aria-label') || ''));
    for (let node = button?.parentElement, i = 0; node && i < 5; node = node.parentElement, i++) {
      if (!node.querySelector('button[aria-label="Agent settings"]')) continue;
      const text = node.innerText.split('\n').map(s=>s.trim()).filter(s=>s && !/^(spark|forum|settings_2|right_panel_close)$/.test(s)).join(' ');
      if (text.length > 2 && text.length < 180) return text;
    }
    return '';
  });
}

export async function restoreTrackedSession(page: Page, job: Job): Promise<void> {
  if (!job.request_id) throw new FlowError('UI_NOT_FOUND', 'Legacy job has no Agent request/session identity. Manual review required; nothing resubmitted.');
  const expected = normalizeTurn(job.prompt);
  const contains = async (): Promise<boolean> => normalizeTurn(await page.locator('body').innerText()).includes(expected);
  if (await contains()) return;
  if (!job.agent_session_title || /untitled/i.test(job.agent_session_title)) {
    throw new FlowError('UI_NOT_FOUND', 'Cannot identify this request in Agent history. Manual review required; nothing resubmitted.');
  }
  const history = page.getByRole('button', {name:/session history/i}).first();
  await history.waitFor({state:'visible',timeout:15_000}); await history.click();
  const item = page.getByRole('button', {name:job.agent_session_title, exact:true});
  await item.first().waitFor({state:'visible',timeout:15_000});
  if (await item.count() !== 1) throw new FlowError('UI_NOT_FOUND','Ambiguous Agent session title; manual review required.');
  await item.click();
  try {
    await page.waitForFunction(text => (document.body.innerText || '').replace(/\s+/g,' ').trim().includes(text), expected, {timeout:15_000});
  } catch {
    throw new FlowError('UI_NOT_FOUND','The selected Agent conversation does not contain the exact tracked request. Nothing resubmitted.');
  }
}

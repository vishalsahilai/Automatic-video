import type { Page } from 'playwright-core';
import { FlowError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import { dismissCookieBanner, sleep } from './ui.js';

// Flow mints scene ids in upper case and project ids in lower case, so both are accepted
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
// Flow moved to flow.google.com/project/<id> (2026-09-05); the labs.google form still redirects there and stays
// accepted as input. Scene Builder lives under /scene/<id>; /scenes/ is accepted for older links. Anything else
// below a project (a media detail view, say) must not parse as "on the project", or navigation would be skipped.
export const FLOW_ROOT = 'https://flow.google.com';
export const FLOW_URL_RE = new RegExp(
  `^https://(?:flow\\.google\\.com|labs\\.google/fx/(?:[a-z]{2}(?:-[A-Za-z]{2})?/)?tools/flow)` +
    `(?:/project/(${UUID})(?:/scenes?/(${UUID}))?)?/?(?:[?#].*)?$`,
);

export interface FlowLocation {
  projectId: string | undefined;
  sceneId: string | undefined;
}

export function parseFlowUrl(url: string): FlowLocation | null {
  const m = FLOW_URL_RE.exec(url);
  if (!m) return null;
  return { projectId: m[1], sceneId: m[2] };
}

export function requireProjectUrl(url: string): string {
  const location = parseFlowUrl(url);
  if (!location?.projectId) {
    throw new FlowError('PROJECT_NOT_FOUND', `not a Flow project URL: ${url}`, { project_url: url });
  }
  return location.projectId;
}

export function sceneUrl(projectUrl: string, sceneId: string): string {
  return `${FLOW_ROOT}/project/${requireProjectUrl(projectUrl)}/scene/${sceneId}`;
}

// Navigation can return HTTP 200 before the SPA reports a missing project.
// Validate the final account/project page rather than treating every logged-in URL as usable.
export async function waitForProjectReady(page: Page, projectId: string, timeout = 20_000): Promise<void> {
  const state = await page.waitForFunction((expected) => {
    const text = document.body?.innerText ?? '';
    if (location.hostname === 'accounts.google.com' || /^\/about(?:\/|$)/.test(location.pathname)) return 'signed-out';
    if (/^\/404(?:\/|$)/.test(location.pathname) || /project not found|project (?:does not|doesn't) exist|프로젝트를 찾을 수/i.test(text)) return 'missing';
    if (location.pathname === '/' && document.querySelector('a[aria-label="Open project"]')) return 'home';
    if (!location.pathname.startsWith('/project/' + expected)) return false;
    return document.querySelector('[contenteditable="true"], textarea, input[aria-label="Editable text"], flow-grid-tile-container') ? 'ready' : false;
  }, projectId, {timeout}).catch(() => null);
  const result = state ? await state.jsonValue() : 'timeout';
  await state?.dispose();
  if (result === 'signed-out') throw new FlowError('NOT_LOGGED_IN', 'Sign in normally to the Google account that owns the selected Flow project.', {url:page.url()});
  if (result === 'missing' || result === 'home') throw new FlowError('PROJECT_NOT_FOUND', 'The selected Flow project is unavailable to the signed-in account. Select an accessible project or create a dedicated Flow project; no prompt was submitted.', {project_id:projectId,url:page.url()});
  if (result !== 'ready') throw new FlowError('UI_NOT_FOUND', 'Flow project did not finish loading. Check the browser page before retrying; no prompt was submitted.', {project_id:projectId,url:page.url()});
}

export async function ensureOnProject(page: Page, projectUrl: string, log: Logger, _settleMs = 5000): Promise<string> {
  const projectId = requireProjectUrl(projectUrl);
  const here = parseFlowUrl(page.url());
  if (here?.projectId !== projectId || here.sceneId) {
    log.info('navigating to project', {projectUrl});
    await page.goto(projectUrl, {waitUntil:'domcontentloaded'});
  }
  await waitForProjectReady(page,projectId);
  if (await dismissCookieBanner(page)) log.info('cookie banner declined');
  return projectId;
}

export async function ensureOnScene(page: Page, url: string, log: Logger, settleMs = 4000): Promise<string> {
  const loc = parseFlowUrl(url);
  if (!loc?.sceneId) throw new FlowError('SCENE_NOT_FOUND', `not a Flow scene URL: ${url}`, { scene_url: url });
  const here = parseFlowUrl(page.url());
  if (here?.sceneId === loc.sceneId) return loc.sceneId;
  log.info('navigating to scene', { url });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await sleep(settleMs);
  assertLoggedIn(page);
  if (await dismissCookieBanner(page)) log.info('cookie banner declined');
  return loc.sceneId;
}

// Signed out, Flow redirects every page to its landing page at /about (?returnUrl=...) instead of the sign-in page
export function isLoggedInUrl(url: string): boolean {
  if (url.includes('accounts.google.com')) return false;
  const u = new URL(url);
  return !(u.hostname === 'flow.google.com' && /^\/about(\/|$)/.test(u.pathname));
}

export function isLoggedIn(page: Page): boolean {
  return isLoggedInUrl(page.url());
}

export function assertLoggedIn(page: Page): void {
  if (!isLoggedIn(page)) {
    throw new FlowError('NOT_LOGGED_IN', 'Flow shows its signed-out page; sign in once in the Flow browser window', {
      url: page.url(),
    });
  }
}

export async function openFlowHome(page: Page, flowUrl: string, settleMs = 4000): Promise<void> {
  await page.goto(flowUrl, { waitUntil: 'domcontentloaded' });
  await sleep(settleMs);
}

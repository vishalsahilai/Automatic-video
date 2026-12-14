import { editableComposer, prepareAgentComposer, composerAttachments } from './composer-layout.js';
import { ensureDirectComposer, configureDirectImage, assertDirectMode } from './direct.js';
import { observeDirectSubmission, redactDiagnostic } from './direct-submit.js';
import { readDirectFailure } from './direct-failure.js';
import { isApprovedZeroCreditImage } from './zero-credit-guard.js';
import crypto from 'node:crypto';
import { normalizeTurn, requestMarker, restoreTrackedSession, sessionTitle } from './tracking.js';
import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { takeScreenshot } from '../browser/screenshot.js';
import type { AppContext } from '../context.js';
import { FlowError } from '../lib/errors.js';
import type { Job } from './jobs.js';
import { type ModelId, label, modelLabel } from './labels.js';
import {
  type GridBaseline,
  type MediaKind,
  type MediaTile,
  downloadedPrefixes,
  isUpload,
  mediaTiles,
  newTiles,
  tileUrl,
  tryDownload,
} from './media.js';
import { ensureOnProject } from './project.js';
import {
  bodyText,
  dismissCookieBanner,
  firstInRegion,
  iconButton,
  isVisible,
  labelButton,
  namedButton,
  pressEscape,
  sleep,
  waitStable,
} from './ui.js';

// Flow's agent chat composer (right-hand panel): settings panel, attach menu (add), send (arrow_forward),
// an optional approval card, and the media grid where outputs appear. This module owns that whole flow.

export interface GenerateArgs {
  kind: MediaKind;
  prompt: string;
  model: ModelId;
  ratio: string;
  duration: number | undefined;
  count: number;
  referenceImages: string[];
  projectUrl: string;
  outputDir: string;
  autoConfirm: boolean;
  resume: boolean;
  jobId: string | undefined;
  editMode: boolean;
}

// Type alias so the result can be stored as a job record (Record<string, unknown>)
export type GenerateResult = {
  status: 'ready_for_confirmation' | 'completed';
  job_id: string;
  files: string[];
  media_ids: string[];
  references_attached: number;
  approval_text: string;
  model: string;
  ratio: string;
  duration?: number;
  elapsed_ms: number;
  prompt: string;
  screenshot?: string;
};

const APPROVAL_TIMEOUT_MS = 120_000;
const RESUME_APPROVAL_TIMEOUT_MS = 30_000;

export async function generateMedia(ctx: AppContext, args: GenerateArgs): Promise<GenerateResult> {
  const started = Date.now();
  const page = await ctx.session.ensureConnected();
  const shots = path.join(ctx.config.stateDir, 'screenshots');
  const modelName = modelLabel(args.model);
  await ensureOnProject(page, args.projectUrl, ctx.log);

  if (args.resume) return resumeGeneration(ctx, page, args, started);
  if (args.kind==='image') return generateDirectImage(ctx,page,args,started);

  await ensureComposer(ctx, page, args.editMode);
  await applyDefaults(ctx, page, args.projectUrl, args.kind, args.ratio, modelName, args.count);
  await ensureComposer(ctx, page, true);

  // Attachments are counted, not diffed: each one has to raise the composer's thumbnail count past what the
  // previous references already put there. Anything already in the composer is the origin, so a stale thumbnail
  // cannot make a reference look attached.
  const origin = (await composerMedia(page)).length;
  let attached = 0;
  for (const ref of args.referenceImages) {
    const want = origin + attached + 1;
    if (await attachReference(ctx, page, ref, want)) attached++;
  }
  // Sending without the reference makes the agent pick an arbitrary project image as the first frame: stop before credits
  if (args.referenceImages.length > 0 && attached < args.referenceImages.length) {
    await clearComposer(ctx, page);
    throw new FlowError(
      'REFERENCE_NOT_ATTACHED',
      `${attached}/${args.referenceImages.length} reference images attached; nothing was sent`,
      { attached, requested: args.referenceImages.length },
      await takeScreenshot(page, shots, 'reference-not-attached'),
    );
  }

  const requestId = crypto.randomUUID();
  const instruction = buildInstruction(args, modelName, attached) + '\n' + requestMarker(requestId);
  const input = composerInput(page);
  await input.click();
  await input.fill('');
  await input.fill(instruction);
  await sleep(400);

  const base = {
    references_attached: attached,
    model: modelName,
    ratio: args.ratio,
    prompt: instruction,
    ...(args.duration !== undefined ? { duration: args.duration } : {}),
  };

  if (!args.autoConfirm) {
    const screenshot = await takeScreenshot(page, shots, `${args.kind}-ready`);
    return {
      status: 'ready_for_confirmation',
      job_id: '',
      files: [],
      media_ids: [],
      approval_text: '',
      elapsed_ms: Date.now() - started,
      ...base,
      ...(screenshot ? { screenshot } : {}),
    };
  }

  // The baseline has to describe the grid as it was before sending, and the grid is still rendering right
  // after navigation — so wait for a stable count, then take it once. Re-reading it later would swallow a
  // fast generation into the baseline and leave the job waiting for an output it already had.
  await waitStable(async () => (await mediaTiles(page)).length);
  const baselineTiles = await outputTiles(page, args.kind);
  const job = ctx.jobs.create({
    request_id: requestId,
    agent_session_title: await sessionTitle(page),
    kind: args.kind,
    phase: 'sending',
    project_url: args.projectUrl,
    output_dir: args.outputDir,
    prompt: instruction,
    model: modelName,
    baseline_tiles: baselineTiles.length,
  });
  const bodyBefore = await bodyText(page);
  await send(ctx, page, input, shots);
  ctx.jobs.update(job.job_id, { phase: 'sent' });

  const approvalText = await awaitStart(ctx, page, {
    bodyBefore,
    jobId: job.job_id,
    kind: args.kind,
    baseline: job,
    timeoutMs: APPROVAL_TIMEOUT_MS,
    sent: instruction,
    nudge: undefined, // No automatic follow-up submission in the isolated test.
  });
  const files = await awaitOutputs(ctx, page, args, job.job_id, job, bodyBefore, shots);
  ctx.jobs.update(job.job_id, { outputs: files.map((f) => ({ media_id: f.media_id, title: f.title })) });
  const result: GenerateResult = {
    status: 'completed',
    job_id: job.job_id,
    files: files.map((f) => f.path),
    media_ids: files.map((f) => f.media_id),
    approval_text: approvalText,
    elapsed_ms: Date.now() - started,
    ...base,
  };
  ctx.jobs.update(job.job_id, { phase: 'done', result });
  return result;
}

async function resumeGeneration(
  ctx: AppContext,
  page: Page,
  args: GenerateArgs,
  started: number,
): Promise<GenerateResult> {
  const shots = path.join(ctx.config.stateDir, 'screenshots');
  const job = args.jobId
    ? ctx.jobs.get(args.jobId)
    : ctx.jobs.findLatest(
        (j) =>
          j.kind === args.kind &&
          j.project_url === args.projectUrl &&
          j.output_dir === args.outputDir &&
          j.phase !== 'failed',
      );
  if (!job) {
    throw new FlowError('GENERATION_TIMEOUT', 'no in-flight generation to resume for this project/output_dir', {
      reason: 'no_job',
      project_url: args.projectUrl,
      output_dir: args.outputDir,
    });
  }
  if (job.phase === 'done' && job.result) {
    ctx.log.info('resume: job already completed', { job_id: job.job_id });
    return { ...(job.result as unknown as GenerateResult), elapsed_ms: Date.now() - started };
  }
  if (job.generation_mode==='direct') {
    if (job.phase==='failed') throw new FlowError('GENERATION_TIMEOUT','The direct generation failed; review it before authorizing a fresh request.');
    // Recover only by observing this project's saved baseline. Never submit again.
    const files=await awaitOutputs(ctx,page,args,job.job_id,job,await bodyText(page),shots);
    const result:GenerateResult={status:'completed',job_id:job.job_id,files:files.map(f=>f.path),media_ids:files.map(f=>f.media_id),references_attached:job.references_attached??0,approval_text:'',model:job.model,ratio:job.ratio??args.ratio,prompt:job.prompt,elapsed_ms:Date.now()-started};
    ctx.jobs.update(job.job_id,{phase:'done',result});
    return result;
  }
  if(args.kind==='image') throw new FlowError('GENERATION_TIMEOUT','This older image request used Agent Mode. Its saved job is preserved for manual review; Direct Generation will not open an Agent conversation or resubmit it.');
  await restoreTrackedSession(page, job);
  if (job.phase === 'failed') throw new FlowError('AGENT_STALLED', 'The tracked Agent request explicitly failed. Manual review is required before a fresh retry.');
  await pressEscape(page);
  const bodyBefore = await bodyText(page);
  const approvalText = await awaitStart(ctx, page, {
    jobId: job.job_id,
    bodyBefore,
    kind: args.kind,
    baseline: job,
    timeoutMs: RESUME_APPROVAL_TIMEOUT_MS,
    sent: job.prompt,
    nudge: undefined,
  });
  const files = await awaitOutputs(ctx, page, args, job.job_id, job, bodyBefore, shots);
  ctx.jobs.update(job.job_id, { outputs: files.map((f) => ({ media_id: f.media_id, title: f.title })) });
  const result: GenerateResult = {
    status: 'completed',
    job_id: job.job_id,
    files: files.map((f) => f.path),
    media_ids: files.map((f) => f.media_id),
    references_attached: 0,
    approval_text: approvalText,
    model: job.model,
    ratio: args.ratio,
    ...(args.duration !== undefined ? { duration: args.duration } : {}),
    elapsed_ms: Date.now() - started,
    prompt: job.prompt,
  };
  ctx.jobs.update(job.job_id, { phase: 'done', result });
  return result;
}

function composerInput(page: Page): Locator {
  return editableComposer(page);
}

async function generateDirectImage(ctx: AppContext,page: Page,args: GenerateArgs,started: number): Promise<GenerateResult> {
  const shots=path.join(ctx.config.stateDir,'screenshots');
  if(args.autoConfirm) {
    const previous=ctx.jobs.findLatest(j=>j.kind==='image'&&j.project_url===args.projectUrl&&j.output_dir===args.outputDir);
    if(previous) {
      if(previous.generation_mode==='direct'&&previous.prompt===args.prompt&&previous.phase==='done'&&previous.result) return {...previous.result as GenerateResult,elapsed_ms:Date.now()-started};
      throw new FlowError('GENERATION_TIMEOUT','A saved request already exists for this scene output. Recover or review it; no duplicate was submitted.');
    }
  }
  await dismissCookieBanner(page);
  await ensureDirectComposer(page);
  const existingFailure=await readDirectFailure(page,args.prompt);
  if(existingFailure) throw new FlowError(existingFailure.restriction?'POLICY_BLOCKED':'GENERATION_TIMEOUT','Flow already shows this prompt as failed: '+redactDiagnostic(existingFailure.message)+'; no retry was made.',{not_charged:existingFailure.not_charged});
  // Clear only the dedicated direct composer; never create an Agent session.
  await clearComposer(ctx,page);
  const settings=await configureDirectImage(page,modelLabel(args.model),args.ratio,args.count);
  if (!settings.generation_allowed) throw new FlowError('QUOTA_EXCEEDED','Direct Generation did not quote zero credits; stopped before submission.',{...settings});
  let attached=0;
  for (const ref of args.referenceImages) if(await attachReference(ctx,page,ref,attached+1)) attached++;
  if(attached!==args.referenceImages.length) throw new FlowError('REFERENCE_NOT_ATTACHED','Direct reference attachment was not verified. Nothing submitted.');
  await assertDirectMode(page);
  const input=composerInput(page);await input.fill(args.prompt);
  if ((await input.innerText()).trim()!==args.prompt.trim()) throw new FlowError('UI_NOT_FOUND','Direct composer did not retain the saved scene prompt.');
  const base={...settings,references_attached:attached,prompt:args.prompt};
  const failureBeforeSubmit=await readDirectFailure(page,args.prompt);
  if(failureBeforeSubmit) throw new FlowError(failureBeforeSubmit.restriction?'POLICY_BLOCKED':'GENERATION_TIMEOUT','Flow shows this prompt as failed: '+redactDiagnostic(failureBeforeSubmit.message)+'; no retry was made.',{not_charged:failureBeforeSubmit.not_charged});
  if (!args.autoConfirm) {
    const screenshot=await takeScreenshot(page,shots,'direct-image-ready');
    return {status:'ready_for_confirmation',job_id:'',files:[],media_ids:[],approval_text:'',elapsed_ms:Date.now()-started,...base,...(screenshot?{screenshot}:{})};
  }
  await waitStable(async()=>(await mediaTiles(page)).length);
  const tiles=await outputTiles(page,'image');
  await assertDirectMode(page);
  // Re-read settings immediately before the sole click; never reuse stale cost approval.
  const verified=await configureDirectImage(page,settings.model,settings.ratio,1);
  if(!verified.generation_allowed) throw new FlowError('QUOTA_EXCEEDED','Direct settings/cost changed before submission; nothing clicked.');
  if((await input.innerText()).trim()!==args.prompt.trim()||(await composerMedia(page)).length!==attached) throw new FlowError('REFERENCE_NOT_ATTACHED','Direct prompt/reference changed before submission; nothing clicked.');
  const job=ctx.jobs.create({generation_mode:'direct',request_id:crypto.randomUUID(),kind:'image',phase:'sending',project_url:args.projectUrl,output_dir:args.outputDir,prompt:args.prompt,model:settings.model,ratio:settings.ratio,thinking_level:settings.thinking_level,references_attached:attached,baseline_tiles:tiles.length,baseline_ids:tiles.flatMap(t=>t.uuid?[t.uuid]:[])});
  const before=await bodyText(page);
  try {
    await observeDirectSubmission(page,args.prompt,async()=>{
      await assertDirectMode(page);
      // The actual direct composer and its submit button share this nearest
      // ancestor. Do not choose an unrelated visible Send/Start generation.
      const root=input.locator('xpath=ancestor::*[.//button[@aria-label="Flow agent"]][1]');
      const button=root.getByRole('button',{name:'Start generation',exact:true});
      if(await button.count()!==1||!(await button.isEnabled({timeout:1000}))) throw new FlowError('SEND_FAILED','The direct composer has no unique enabled Start generation button; nothing clicked.');
      await button.click({timeout:5000});
    },submission=>{ctx.jobs.update(job.job_id,{submission});});
  } catch(error) {
    if(ctx.jobs.get(job.job_id)?.submission?.status==='rejected') ctx.jobs.update(job.job_id,{phase:'failed',error:error instanceof Error?redactDiagnostic(error.message):'Flow rejected generation'});
    const screenshot=await takeScreenshot(page,shots,'direct-submission-not-acknowledged');
    if(error instanceof FlowError)error.screenshot=screenshot;
    // Keep an uncertain request's page open, including transient provider errors.
    // Closing it or reloading can abort its still-pending browser request.
    await ctx.session.detachForManualReview();
    throw error;
  }
  ctx.jobs.update(job.job_id,{phase:'sent'});
  ctx.log.info('Direct generation transport acknowledged; awaiting output',{job_id:job.job_id});
  const files=await awaitOutputs(ctx,page,args,job.job_id,job,before,shots);
  const result:GenerateResult={status:'completed',job_id:job.job_id,files:files.map(f=>f.path),media_ids:files.map(f=>f.media_id),approval_text:settings.credit_quote,elapsed_ms:Date.now()-started,...base};
  ctx.jobs.update(job.job_id,{phase:'done',outputs:files.map(f=>({media_id:f.media_id,title:f.title})),result});return result;
}

function buildInstruction(args: GenerateArgs, modelName: string, attached: number): string {
  if (args.editMode) {
    return `Edit the last generated video (keep the same ${args.duration ?? 8}-second length and ${args.ratio} ratio): ${args.prompt}`;
  }
  if (args.kind === 'image') {
    const n = args.count === 1 ? 'one image' : `${args.count} images`;
    return (
      `Generate ${n} in ${args.ratio} aspect ratio with ${modelName}` +
      (attached ? ', using the attached image as the visual reference' : '') +
      `. Do not add text or captions unless the description asks for it. Image: ${args.prompt}`
    );
  }
  return (
    `Generate one ${args.duration ?? 8}-second ${args.ratio} video with ${modelName}` +
    (attached ? ', using the attached image as the first frame and keeping its composition, palette and subject' : '') +
    `. Do not add text, captions, music or narration. Scene: ${args.prompt}`
  );
}

// The settings panel replaces the chat in place and has no close button: each page is left through its back button
async function closeSidePanels(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const back = namedButton(page, 'back', 'exact').first();
    if (!(await isVisible(back))) break;
    await back.click().catch(() => undefined);
    await sleep(600);
  }
  await pressEscape(page);
}

// Thumbnails attached to the composer sit in the bottom-right box; grid tiles and suggestion cards do not
async function composerMedia(page: Page): Promise<string[]> {
  return composerAttachments(page);
}

async function clearComposer(ctx: AppContext, page: Page): Promise<void> {
  await composerInput(page).fill('');
  const clear = labelButton(page, 'clearPrompt').first();
  if (await isVisible(clear)) {
    await clear.click().catch(() => undefined);
    await sleep(500);
  }
  for (let i = 0; i < 16 && (await composerMedia(page)).length > 0; i++) {
    const root = composerInput(page).locator('xpath=ancestor::*[.//button[contains(@aria-label,"prompt box") or contains(@aria-label,"소재 추가")]][1]');
    const cancel = root.locator('button').filter({ hasText: /^\s*(?:cancel|close)\s*$/ }).first();
    if (!(await isVisible(cancel))) break;
    const element = await cancel.elementHandle();
    await cancel.click();
    await page.waitForFunction(el => !el || !el.isConnected || el.getBoundingClientRect().width === 0, element, { timeout: 5000 });
    await element?.dispose();
  }
  if ((await composerMedia(page)).length > 0) throw new FlowError('REFERENCE_NOT_ATTACHED', 'Stale composer references could not be cleared; nothing was submitted.');
}

async function ensureComposer(ctx: AppContext, page: Page, keepSession: boolean): Promise<void> {
  if (await dismissCookieBanner(page)) ctx.log.info('cookie banner declined');
  await closeSidePanels(page);
  try {
    const layout = await prepareAgentComposer(page, !keepSession);
    ctx.log.info('composer ready from DOM', layout);
  } catch (error) {
    const shot = await takeScreenshot(page, path.join(ctx.config.stateDir, 'screenshots'), 'composer-layout-not-ready');
    if (error instanceof FlowError) { error.screenshot = shot; throw error; }
    throw new FlowError('UI_NOT_FOUND', 'Flow Agent composer/layout did not become ready: ' + String(error), {}, shot);
  }
  await clearComposer(ctx, page);
}

// Agent settings panel (2026-12-03): "confirm before generating" = Never on the main page, then a sub-page per
// media kind holding the model radio group and the ratio / count radios. Choices apply on click; there is no Save.
const appliedDefaults = new Map<string, string>();
async function applyDefaults(
  ctx: AppContext,
  page: Page,
  projectUrl: string,
  kind: MediaKind,
  ratio: string,
  modelName: string,
  count: number,
): Promise<void> {
  const key = `${projectUrl}|${kind}|${ratio}|${modelName}|${count}`;
  if (appliedDefaults.get(`${projectUrl}|${kind}`) === key) return;
  await namedButton(page, 'agentSettings').first().click({ timeout: 10_000 });
  const section = labelButton(page, kind === 'video' ? 'videoDefaults' : 'imageDefaults').first();
  await section.waitFor({ timeout: 10_000 });
  await sleep(500);
  // Isolated test: preserve the account confirmation policy.
  await section.click();
  await page.getByRole('radiogroup').first().waitFor({ timeout: 10_000 });
  await sleep(500);
  const model = page.locator('label').filter({ hasText: modelName }).first();
  if (await isVisible(model)) await model.click();
  else throw new FlowError('MODEL_NOT_AVAILABLE',`Requested model ${modelName} is not available in this account. No generation was submitted.`);
  await chooseRatio(ctx, page, ratio);
  const countBtn = page.getByRole('radio').filter({ hasText: new RegExp(`^\\s*x${count}\\s*$`) });
  await countBtn.click({ timeout: 5000 });
  if (await countBtn.getAttribute('aria-checked')!=='true') throw new FlowError('UI_NOT_FOUND','Image output count was not applied; nothing submitted.');
  await sleep(500);
  await takeScreenshot(page, path.join(ctx.config.stateDir, 'screenshots'), `${kind}-defaults`);
  await closeSidePanels(page);
  appliedDefaults.set(`${projectUrl}|${kind}`, key);
  ctx.log.info('agent defaults applied', { kind, ratio, model: modelName, count });
}

// Image ratio became a dropdown of "1:1 프로필"-style options (2026-12-05); video still uses radios (2026-12-07)
async function chooseRatio(ctx: AppContext, page: Page, ratio: string): Promise<void> {
  const dropdown = namedButton(page, 'aspectRatio').first();
  if (await isVisible(dropdown)) {
    if (new RegExp(`:\\s*${ratio}\\s*$`).test((await dropdown.getAttribute('aria-label')) ?? '')) return;
    await dropdown.click();
    // Anchored so that "1:1" does not pick "21:9"
    const option = page.getByRole('menuitemradio').filter({ hasText: new RegExp(`^\\s*${ratio}(?:\\s|$)`) });
    await option
      .first()
      .click({ timeout: 5000 })
      .catch(async () => {
        ctx.log.warn('ratio option not found', { ratio });
        await pressEscape(page);
      });
    await sleep(300);
    return;
  }
  const radio = page.getByRole('radio').filter({ hasText: new RegExp(`${ratio}\\s*$`) });
  await radio.click({ timeout: 5000 }).catch(() => ctx.log.warn('ratio button not found', { ratio }));
}

// attach button → Upload media → file chooser → click the uploaded item in the picker → confirm a new composer thumbnail
export async function attachReference(ctx: AppContext,page: Page,filePath: string,expected: number): Promise<boolean> {
  if (!fs.existsSync(filePath)) throw new FlowError('REFERENCE_NOT_ATTACHED',`Reference file not found: ${filePath}`);
  const shots=path.join(ctx.config.stateDir,'screenshots');
  if ((await composerMedia(page)).length>=expected) return true;
  const attach=namedButton(page,'attachToPrompt').first();
  if (await attach.getAttribute('aria-expanded')==='true') await pressEscape(page);
  await attach.click();
  const upload=labelButton(page,'uploadMedia').last();await upload.waitFor({timeout:10_000});
  const basename=path.basename(filePath);
  const option=page.getByRole('option').filter({has:page.getByText(basename,{exact:true})}).filter({visible:true});
  const confirm=labelButton(page,'addToPrompt','exact').first();
  // Production staged reference names are content hashes. Reuse the unique matching
  // asset in this project rather than uploading it for every one of the 65 prompts.
  const reusable=/^[a-f0-9]{64}\.(?:png|jpe?g|webp)$/i.test(basename);
  if (reusable) await option.first().waitFor({state:'visible',timeout:2500}).catch(()=>undefined);
  if (!(reusable && await option.count()===1)) {
    const [chooser]=await Promise.all([page.waitForEvent('filechooser',{timeout:15_000}),upload.click()]);
    await chooser.setFiles(filePath);
    ctx.log.info('reference file chosen',{name:basename});
    const rights=page.getByText(/^Rights to use this image$/i).filter({visible:true}).first();
    const uploadDeadline=Date.now()+60_000;
    while (true) {
      if ((await composerMedia(page)).length>=expected) return true;
      if (await rights.isVisible() || await option.first().isVisible() || await confirm.isVisible()) break;
      if (Date.now()>=uploadDeadline) throw new FlowError('REFERENCE_NOT_ATTACHED','Reference upload did not become available within 60 seconds; nothing was submitted.');
      await sleep(200);
    }
    if (await rights.isVisible()) {
      const screenshot=await takeScreenshot(page,shots,'reference-rights-manual-review');
      await ctx.session.detachForManualReview();
      throw new FlowError('REFERENCE_NOT_ATTACHED','Manual image-rights confirmation is required in the Flow browser. Review the visible Rights to use this image dialog yourself; no prompt was submitted.',{requires_user_action:true,project_url:page.url()},screenshot);
    }
    // Current Flow shows uploaded assets as role=option and leaves them unselected.
    // Older layouts auto-select uploads and can proceed straight to confirmation.
    // Upload completion can attach directly and destroy the picker. Never ask
    // Playwright to wait for an optional confirmation button to exist.
    if ((await composerMedia(page)).length>=expected) return true;
  } else ctx.log.info('reusing project reference',{name:basename});
  if ((await composerMedia(page)).length>=expected) return true;
  const count=await option.count();
  if (count>1) throw new FlowError('REFERENCE_NOT_ATTACHED','Multiple reference assets have the same name; no image was selected or submitted.');
  if (count===1 && await option.getAttribute('aria-selected')!=='true') await option.click();
  // Existing-asset options can attach immediately; new uploads may instead
  // require Add to prompt. Observe either transition, never wait on a vanished panel.
  const start=Date.now();let confirmed=false;
  while (Date.now()-start<15_000) {
    if ((await composerMedia(page)).length>=expected) return true;
    if (!confirmed && await confirm.isVisible().catch(()=>false)) {
      // Bound the visibility-to-action race when Flow auto-attaches the image.
      // A disappearing button is successful only if the composer proves attachment.
      try {
        if (await confirm.isEnabled({timeout:250})) {
          await confirm.click({timeout:1000});confirmed=true;
        }
      } catch (error) {
        if ((await composerMedia(page)).length>=expected) return true;
        if (!(error instanceof Error) || error.name!=='TimeoutError') throw error;
      }
    }
    await sleep(200);
  }
  throw new FlowError('REFERENCE_NOT_ATTACHED','Selected reference did not appear in the composer. Nothing was submitted.',{},await takeScreenshot(page,shots,'ref-not-attached'));
}

// Submit once through the current explicit button; ambiguous acceptance requires recovery.
export async function sendComposerOnce(page: Page): Promise<void> {
  const button=page.getByRole('button',{name:/^(?:Start generation|Send|전송)$/i}).filter({visible:true}).first();
  await button.waitFor({state:'visible',timeout:10_000});
  if (!(await button.isEnabled())) throw new FlowError('SEND_FAILED','Composer is not ready to submit (upload may still be processing); nothing was clicked.');
  // Exactly one explicit click; never fall back to Enter or a second submission.
  await button.click({timeout:10_000});
}

async function send(ctx: AppContext,page: Page,input: Locator,shots: string): Promise<void> {
  await sendComposerOnce(page);
  try {
    await page.waitForFunction(() => {
      const input=Array.from(document.querySelectorAll<HTMLElement>('[contenteditable="true"],textarea')).find(e=>e.getBoundingClientRect().width>0);
      return !input || ((input as HTMLTextAreaElement).value ?? input.innerText).trim().length<20;
    },undefined,{timeout:15_000});
    ctx.log.info('generation request sent once');
  } catch {
    throw new FlowError('SEND_FAILED','Submission outcome is uncertain; no second click was made. Recover the tracked job instead of resubmitting.',{},await takeScreenshot(page,shots,'send-not-confirmed'));
  }
}

function freshText(now: string, before: string): string {
  return now.length > before.length ? now.slice(Math.max(0, before.length - 200)) : '';
}

async function failIfPolicyBlocked(ctx: AppContext, page: Page, bodyBefore: string): Promise<void> {
  const fresh = freshText(await bodyText(page), bodyBefore);
  if (label('policyBlocked').test(fresh)) {
    throw new FlowError(
      'POLICY_BLOCKED',
      'generator refused the prompt as a possible policy violation; nothing generated',
      {},
      await takeScreenshot(page, path.join(ctx.config.stateDir, 'screenshots'), 'policy-blocked'),
    );
  }
}

// Card items are text nodes in the right-hand chat panel (below the top bar), not <button>s
async function findApproveButton(page: Page): Promise<Locator | null> {
  return firstInRegion(page, page.getByText(label('approve', 'exact')), 'right', 100);
}

interface StartWatch {
  jobId?: string;
  bodyBefore: string;
  kind: MediaKind;
  baseline: GridBaseline;
  timeoutMs: number;
  // The message the agent is answering; without it (resume) the agent's reply is not judged
  sent: string | undefined;
  nudge: string | undefined;
}

// The agent's turn is over when the composer shows send again instead of stop
async function agentBusy(page: Page): Promise<boolean> {
  return isVisible(iconButton(page, 'stop').last());
}

// Fails with the agent's own reply when it ends its turns without generating, instead of hanging until the caller gives up
async function awaitStart(ctx: AppContext, page: Page, w: StartWatch): Promise<string> {
  const shots = path.join(ctx.config.stateDir, 'screenshots');
  const t0 = Date.now();
  let before = w.bodyBefore;
  let sent = w.sent;
  let nudged = false;
  while (Date.now() - t0 < w.timeoutMs) {
    await sleep(1500);
    const approve = await findApproveButton(page);
    if (approve) {
      const approvalText = (await bodyText(page)).slice(-1200);
      await takeScreenshot(page, shots, 'approval-card');
      const cardTexts = await approve.evaluate((el) => {
        const texts: string[] = []; let node: Element | null = el;
        for (let i = 0; node && i < 6; i++, node = node.parentElement) {
          const t = (node as HTMLElement).innerText || ''; if (t.length <= 2500) texts.push(t);
        } return texts;
      });
      if (w.kind !== 'image' || !cardTexts.some(isApprovedZeroCreditImage)) {
        throw new FlowError('APPROVAL_TIMEOUT', 'Unverified or nonzero-cost confirmation: stopped before approval', {}, await takeScreenshot(page, shots, 'approval-stopped'));
      }
      await approve.click();
      ctx.log.info('approval clicked', { card: /크레딧[^\n]*|credits?[^\n]*/i.exec(approvalText)?.[0] });
      return approvalText;
    }
    await failIfPolicyBlocked(ctx, page, before);
    const body = await bodyText(page);
    const reply = sent !== undefined && !(await agentBusy(page)) ? agentReply(body, sent) : undefined;
    // A finished reply like "I'm not generating any image" must not count as the generating label (2026-12-07)
    if ((reply === undefined || w.kind === 'video') && label('generating').test(freshText(body, before))) {
      ctx.log.info('generation already running (no approval card)');
      return '';
    }
    if ((await freshTiles(page, w.kind, w.baseline)).length > 0) {
      ctx.log.info('new media tile appeared; generation started');
      return '';
    }
    if (reply === undefined) continue;

    // Capture the matching conversation before a reload can restore an older one.
    if (w.jobId) {
      const screenshot = await takeScreenshot(page, shots, 'tracked-agent-reply');
      ctx.jobs.update(w.jobId, {agent_session_title:await sessionTitle(page),agent_reply:clip(reply,1600),...(screenshot?{agent_reply_screenshot:screenshot}:{})});
    }
    if (/something went wrong|try again|failed|quota|out of credits/i.test(reply)) {
      if (w.jobId) ctx.jobs.update(w.jobId,{phase:'failed',error:clip(reply,1600)});
      throw new FlowError(label('quotaExceeded').test(reply)?'QUOTA_EXCEEDED':'AGENT_STALLED',
        'Tracked Agent request failed: '+clip(reply,200),{},await takeScreenshot(page,shots,'tracked-agent-failed'));
    }

    // Only the grid decides: "No image will be generated" reads like success
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
    for (let i = 0; i < 3; i++) {
      await sleep(3000);
      if ((await freshTiles(page, w.kind, w.baseline)).length > 0) {
        ctx.log.info('new media tile appeared after reload; generation started');
        return '';
      }
    }
    before = await bodyText(page);
    if (w.nudge !== undefined && !nudged) {
      ctx.log.info('agent ended its turn without generating; nudging', { reply: reply.slice(0, 300) });
      const input = composerInput(page);
      await input.click().catch(() => undefined);
      await input.fill(w.nudge).catch(() => undefined);
      await page.keyboard.press('Enter').catch(() => undefined);
      sent = w.nudge;
      nudged = true;
      continue;
    }
    // A video render can outlast the agent's turn without a tile yet, so a quiet reply is no verdict there
    if (w.kind === 'video') {
      sent = undefined;
      continue;
    }
    const quota = label('quotaExceeded').test(reply);
    ctx.log.warn('agent ended its turn without generating', { quota, nudged, reply: reply.slice(0, 300) });
    throw new FlowError(
      quota ? 'QUOTA_EXCEEDED' : 'AGENT_STALLED',
      `agent ended its turn without generating${nudged ? ' (also after a nudge)' : ''}: ${clip(reply, 200)}`,
      { agent_reply: clip(reply, 800), nudged, elapsed_ms: Date.now() - t0 },
      await takeScreenshot(page, shots, quota ? 'quota-exceeded' : 'agent-stalled'),
    );
  }
  // Still working at the deadline (a long video plan, a slow approval): media polling decides
  return '';
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

// Chat text between the last copy of `sent` and the feedback buttons Flow adds once a reply is complete
export function agentReply(body: string, sent: string): string | undefined {
  const words = normalizeTurn(sent).split(' ').map(word => word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
  const matches = [...body.matchAll(new RegExp(words.join('\\s+'),'g'))];
  const match = matches[matches.length-1];
  if (!match) return undefined;
  const after = body.slice((match.index ?? 0) + match[0].length);
  const end = after.lastIndexOf('thumb_up');
  if (end < 0) return undefined;
  const lines = after
    .slice(0, end)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  // Drops icon ligatures and the "show thinking" toggle, the line right before its chevron
  return lines.filter((l, i) => !/^[a-z0-9_]+$/.test(l) && lines[i + 1] !== 'arrow_forward_ios').join('\n');
}

async function outputTiles(page: Page, kind: MediaKind): Promise<MediaTile[]> {
  return (await mediaTiles(page)).filter((t) => t.kind === kind && !isUpload(t));
}

async function freshTiles(page: Page, kind: MediaKind, baseline: GridBaseline): Promise<MediaTile[]> {
  return newTiles(await outputTiles(page, kind), baseline);
}

async function awaitOutputs(
  ctx: AppContext,
  page: Page,
  args: GenerateArgs,
  jobId: string,
  baseline: GridBaseline,
  bodyBefore: string,
  shots: string,
): Promise<{ path: string; media_id: string; title: string }[]> {
  fs.mkdirSync(args.outputDir, { recursive: true });
  const onDisk = downloadedPrefixes(args.outputDir);
  const tried = new Set<string>();
  const files: { path: string; media_id: string; title: string }[] = [];
  const t0 = Date.now();
  let lastShot = 0;
  let lastReload = Date.now();
  while (Date.now() - t0 < ctx.config.generationTimeoutMs && files.length < args.count) {
    await sleep(ctx.config.pollIntervalMs);
    await failIfPolicyBlocked(ctx, page, bodyBefore);
    const direct=ctx.jobs.get(jobId)?.generation_mode==='direct';
    if(direct) {
      const failure=await readDirectFailure(page,args.prompt);
      if(failure) {
        const error=redactDiagnostic(failure.message);
        ctx.jobs.update(jobId,{phase:'failed',error,submission:{...(ctx.jobs.get(jobId)?.submission??{clicked:true,request_seen:false,console_errors:[],request_failures:[],observed_posts:[]}),status:'rejected',provider_error:error,provider_failure_kind:failure.restriction?'restriction':'generation',provider_not_charged:failure.not_charged}});
        throw new FlowError(failure.restriction?'POLICY_BLOCKED':'GENERATION_TIMEOUT','Flow generation failed: '+error+'; no retry was made.',{not_charged:failure.not_charged},await takeScreenshot(page,shots,'direct-generation-error-tile'));
      }
      const alerts=await page.locator('[role="alert"]:visible,mat-snack-bar-container:visible').allTextContents();
      const error=alerts.find(text=>/failed|couldn.t|could not|quota|not enough credits|not authorized|permission denied|try again/i.test(text));
      if(error) throw new FlowError('GENERATION_TIMEOUT','Flow displayed a generation error: '+redactDiagnostic(error)+'; no retry was made.',{},await takeScreenshot(page,shots,'direct-generation-error'));
    }
    // Flow's SPA does not push finished generations into the grid — polling the DOM alone shows the
    // baseline count forever, so every job timed out while the videos were in fact ready (byblos-book
    // 2026-09-05: 6 tiles reported for 30 min while the project grew from 5 to 8). Reload to pull them in.
    if (Date.now() - lastReload > 60_000 && (!direct || ctx.jobs.get(jobId)?.submission?.status==='transport_acknowledged')) {
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await sleep(4000);
      lastReload = Date.now();
    }
    const fresh = (await freshTiles(page, args.kind, baseline)).filter((t) => !tried.has(t.url));
    if (ctx.jobs.get(jobId)?.generation_mode==='direct' && fresh.length>args.count) throw new FlowError('GENERATION_TIMEOUT','Multiple new images appeared for a single direct request; mapping is ambiguous. No image was assigned or resubmitted.');
    if (fresh.length > 0) {
      await sleep(3000); // the thumbnail appears before encoding finishes
      for (const tile of fresh) {
        const attempt = await tryDownload(ctx.session.getContext(), tileUrl(tile), args.kind, args.outputDir, jobId);
        if (attempt.outcome !== 'ok') {
          ctx.log.warn('download retry later', { title: tile.title, reason: attempt.reason });
          continue;
        }
        tried.add(tile.url);
        const { media_id, path: file, bytes } = attempt.file;
        // A re-signed address makes the same clip look like a new tile; the digest is what says otherwise
        if (files.some((f) => f.media_id === media_id)) continue;
        ctx.log.info(onDisk.has(media_id) ? 'output already downloaded' : 'output downloaded', {
          id: media_id,
          path: file,
          bytes,
        });
        onDisk.add(media_id);
        files.push({ path: file, media_id, title: tile.title });
      }
    }
    const minute = Math.floor((Date.now() - t0) / 60_000);
    if (minute > lastShot) {
      lastShot = minute;
      await takeScreenshot(page, shots, `wait-${minute}m`);
    }
  }
  if (files.length === 0) {
    throw new FlowError(
      'GENERATION_TIMEOUT',
      `no ${args.kind}/* media appeared within ${Math.round(ctx.config.generationTimeoutMs / 1000)}s`,
      { baseline_tiles: baseline.baseline_tiles, tiles_now: (await outputTiles(page, args.kind)).length },
      await takeScreenshot(page, shots, 'generation-timeout'),
    );
  }
  return files;
}

export function describeJob(job: Job): Record<string, unknown> {
  return { job_id: job.job_id, kind: job.kind, phase: job.phase, created_at: job.created_at, model: job.model };
}

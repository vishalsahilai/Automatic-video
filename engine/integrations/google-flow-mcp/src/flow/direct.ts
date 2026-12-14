import type { Page, Locator } from 'playwright-core';
import { FlowError } from '../lib/errors.js';
import { editableComposer } from './composer-layout.js';

const toggle = (page: Page) => page.getByRole('button',{name:/^Flow agent$/i}).filter({visible:true}).first();

export async function assertDirectMode(page: Page): Promise<void> {
  const button=toggle(page);
  const off=await button.getAttribute('aria-pressed',{timeout:1000})==='false' || /spark_off/.test(await button.innerText({timeout:1000}));
  if (!off || await page.getByRole('button',{name:/^Agent settings$/i}).isVisible())
    throw new FlowError('UI_NOT_FOUND','Direct Generation Mode could not be verified; no request was submitted.');
  await page.getByRole('button',{name:'Settings trigger',exact:true}).waitFor({state:'visible',timeout:5000});
}

export async function ensureDirectComposer(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  for (let i=0;i<3 && await page.getByRole('radio').filter({hasText:/^\s*(?:image\s*)?Image\s*$/i}).isVisible();i++) await page.keyboard.press('Escape');
  const button=toggle(page);
  await button.waitFor({state:'visible',timeout:10000});
  const state=await button.getAttribute('aria-pressed');
  const icon=await button.innerText();
  if (state==='true' || (!/spark_off/.test(icon) && /spark/.test(icon))) await button.click({timeout:3000});
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>/^Flow agent$/i.test(b.getAttribute('aria-label')??'') && (b.getAttribute('aria-pressed')==='false'||/spark_off/.test(b.textContent??''))),undefined,{timeout:5000});
  await assertDirectMode(page);
  await editableComposer(page).waitFor({state:'visible',timeout:5000});
}

async function checked(locator: Locator): Promise<void> {
  await locator.click({timeout:3000});
  if (await locator.getAttribute('aria-checked',{timeout:1000})!=='true') throw new FlowError('UI_NOT_FOUND','Direct generation setting did not become selected; nothing was submitted.');
}

export interface DirectSettings { generation_mode:'direct'; model:string; ratio:string; count:number; thinking_level:string; credit_quote:string; generation_allowed:boolean; }

export async function configureDirectImage(page: Page, model: string, ratio: string, count: number): Promise<DirectSettings> {
  await assertDirectMode(page);
  if (model!=='Nano Banana 2.1'||ratio!=='16:9'||count!==1) throw new FlowError('UI_NOT_FOUND','Money Atlas Direct Generation requires Nano Banana 2.1, 16:9 and x1.');
  await page.getByRole('button',{name:'Settings trigger',exact:true}).click({timeout:3000});
  const image=page.getByRole('radio').filter({hasText:/^\s*(?:image\s*)?Image\s*$/i});
  await checked(image);
  const aspect=page.getByRole('button',{name:/^Aspect ratio:/});
  if (await aspect.getAttribute('aria-label')!==`Aspect ratio: ${ratio}`) {
    await aspect.click({timeout:3000});
    await page.getByRole('menuitemradio').filter({hasText:/^\s*16:9(?:\s|$)/}).click({timeout:3000});
  }
  const modelButton=page.getByRole('button',{name:'Select model family',exact:true});
  if (!(await modelButton.innerText()).includes(model)) {
    await modelButton.click({timeout:3000});
    await page.getByRole('menuitem',{name:/^(?:🍌\s*)?Nano Banana 2\.1$/}).click({timeout:3000});
    // The current menu remains open after selection.
    if (await page.getByRole('menuitem',{name:/Nano Banana 2\.1/}).isVisible()) await page.keyboard.press('Escape');
  }
  await checked(page.getByRole('radio',{name:'x1',exact:true}));
  const thinking=page.getByRole('button',{name:/^Thinking level(?::|$)/}).or(page.getByRole('combobox',{name:/Thinking level/i})).filter({visible:true}).first();
  let medium=false;
  if (await thinking.isVisible() && await thinking.isEnabled({timeout:250})) {
    if (!/Medium/i.test(await thinking.innerText())) {
      await thinking.click({timeout:3000});
      const option=page.getByRole('option',{name:'Medium',exact:true}).or(page.getByRole('menuitemradio',{name:'Medium',exact:true})).or(page.getByRole('menuitem',{name:'Medium',exact:true})).or(page.getByRole('radio',{name:'Medium',exact:true})).filter({visible:true}).first();
      const available=await option.waitFor({state:'visible',timeout:1500}).then(()=>true).catch(error=>{if(error.name==='TimeoutError')return false;throw error;});
      if(available && await option.isEnabled({timeout:250})) await option.click({timeout:3000});
      else await page.keyboard.press('Escape');
    }
    medium=await thinking.isVisible() && /Medium/i.test(await thinking.innerText({timeout:250}));
  }
  // Some dropdown layouts close the settings popup with Escape. Reopen it for
  // mandatory setting/cost verification; optional thinking never weakens these.
  if(!(await image.isVisible())) await page.getByRole('button',{name:'Settings trigger',exact:true}).click({timeout:3000});
  if (await image.getAttribute('aria-checked')!=='true' || !(await modelButton.innerText()).includes(model) || await aspect.getAttribute('aria-label')!==`Aspect ratio: ${ratio}` || await page.getByRole('radio',{name:'x1',exact:true}).getAttribute('aria-checked')!=='true') throw new FlowError('UI_NOT_FOUND','Direct generation settings verification failed.');
  const quote=page.getByText(/^Generating will use\s+\d+(?:\.\d+)? credits?$/i).filter({visible:true}).first();
  const creditQuote=(await quote.innerText({timeout:3000})).replace(/\s+/g,' ').trim();
  const zero=/^Generating will use 0(?:\.0+)? credits?$/i.test(creditQuote.trim());
  await page.keyboard.press('Escape');
  await assertDirectMode(page);
  return {generation_mode:'direct',model,ratio,count,thinking_level:medium?'Medium':'default',credit_quote:creditQuote,generation_allowed:zero};
}

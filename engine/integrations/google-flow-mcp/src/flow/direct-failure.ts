import type { Page } from 'playwright-core';

export interface DirectFailure {message:string;restriction:boolean;not_charged:boolean;}

// Current Flow renders failures inside a media tile, without role=alert or a
// downloadable img. Bind it to this exact saved prompt, not unrelated old tiles.
export async function readDirectFailure(page:Page,prompt:string):Promise<DirectFailure|undefined> {
  return page.evaluate(expected=>{
    const normalize=(value:string)=>value.replace(/\s+/g,' ').trim();
    for(const error of document.querySelectorAll<HTMLElement>('flow-image-tile flow-error-tile')) {
      const r=error.getBoundingClientRect();if(!r.width||!r.height)continue;
      const title=error.closest('flow-grid-tile-container')?.getAttribute('aria-label')??'';
      if(normalize(title)!==normalize(expected))continue;
      const message=error.querySelector<HTMLElement>('.error-message-text')?.innerText?.trim()??error.innerText;
      return {message,restriction:/unusual activity|restricted|not authorized|permission denied|policy|suspicious/i.test(message),not_charged:/not been charged|not charged/i.test(error.innerText)};
    }
    return undefined;
  },prompt);
}

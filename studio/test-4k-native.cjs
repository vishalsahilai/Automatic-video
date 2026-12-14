const fs=require('fs'),Modern=require('./electron/modern-caprocket.cjs');const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{const m=new Modern('C:/Users/sahil/CapRocket-Custom/test-results/4k-segment-qa-session');console.log(await m.open('C:/Users/sahil/CapRocket-Custom/test-results/modern-native/video027-4k-segment.json'));const c=await m.ensure();try{
await m.dialog(c,'save','C:/Users/sahil/CapRocket-Custom/test-results/modern-native/video027-4k-native-saved.json');
console.log(await c.renderer.evaluate(`(()=>{document.querySelector('button[aria-label="Save"]').dispatchEvent(new MouseEvent('click',{bubbles:true,altKey:true}));return document.body.innerText.slice(-700);})()`));await sleep(1500);
console.log('saved',fs.existsSync('test-results/modern-native/video027-4k-native-saved.json'));
await m.dialog(c,'export','C:/Users/sahil/CapRocket-Custom/test-results/modern-native/Video_027_Modern_4K_Segment.mp4');await c.renderer.evaluate('void window.__fve.exportNow()');
for(let i=0;i<2400;i++){await sleep(1000);const state=await c.renderer.evaluate('document.body.innerText.slice(-1000)');if(i%10===0)console.log(state);fs.writeFileSync('test-results/modern-native/4k-segment-status.txt',state);if(state.includes('Export complete')||state.includes('Export failed'))break;}
}finally{c.main.close();c.renderer.close();}process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});

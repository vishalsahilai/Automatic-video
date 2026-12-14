"""Lossless script segmentation and visual prompts via selectable metered APIs."""
from __future__ import annotations
import base64
import os
import subprocess
from pathlib import Path
import hashlib
import json
import re
from urllib.request import Request, build_opener, HTTPRedirectHandler, ProxyHandler
from urllib.error import HTTPError, URLError
from .secure_settings import qwen_endpoint
from .flow.batch import atomic, read, exclusive
from .api_usage import UsageLedger,compact


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise RuntimeError('API redirect refused to protect credentials.')


def reference_preview(path):
    """Decode/resize only the API copy with the app's existing bundled FFmpeg."""
    image=Path(path)
    if image.suffix.lower() not in {'.png','.jpg','.jpeg','.webp'} or image.stat().st_size>16*1024*1024:
        raise ValueError('Choose a PNG, JPG or WEBP character reference up to 16 MB.')
    result=subprocess.run([os.environ.get('FFMPEG_PATH','ffmpeg'),'-v','error','-i',str(image),'-frames:v','1',
        '-vf','scale=768:768:force_original_aspect_ratio=decrease','-f','image2pipe','-vcodec','mjpeg','-q:v','3','pipe:1'],
        capture_output=True,timeout=25,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if result.returncode or not result.stdout:raise ValueError('The selected character image cannot be decoded. Choose a valid PNG, JPG or WEBP.')
    return result.stdout


def ai_configuration(settings):
    provider=settings['provider']
    if provider=='gemini':return {'provider':'gemini','model':settings['gemini_model'].strip(),'base_url':'https://generativelanguage.googleapis.com/v1beta'}
    if provider not in {'openai','qwen'}:raise ValueError('Choose OpenAI, Qwen or Gemini.')
    url='https://api.openai.com/v1/chat/completions' if provider=='openai' else qwen_endpoint(settings['qwen_base_url'])
    return {'provider':provider,'model':settings[provider+'_model'].strip(),'base_url':url.rsplit('/chat/completions',1)[0]}


class PlannerAPI:
    def __init__(self, settings, transport=None):
        from .secure_settings import DEFAULTS
        self.settings=dict(DEFAULTS,**settings);settings=self.settings
        if settings['rtk_proxy_enabled']:raise ValueError('RTK proxy routing has not been verified and is disabled.')
        self.ledger=None;self.usage_event=None;self._reference_encoded=None
        info=ai_configuration(settings)
        self.provider = info['provider']
        self.key = settings[self.provider+'_key']
        self.model = settings[self.provider+'_model'].strip()
        self.url = 'https://api.openai.com/v1/chat/completions' if self.provider == 'openai' else qwen_endpoint(settings['qwen_base_url'])
        self.transport = transport
        self.reference=settings.get('character_reference')
        if not self.key or not self.model:
            raise ValueError('Configure the selected AI provider API key and a JSON-capable Chat Completions model in Settings.')

    def test_connection(self):
        """Non-generating model-list request: never submits a completion or script."""
        url=self.url.rsplit('/chat/completions',1)[0]+'/models'
        try:
            if self.transport:
                response=self.transport(url,self.key,None)
            else:
                request=Request(url,headers={'Authorization':'Bearer '+self.key},method='GET')
                with build_opener(ProxyHandler({}),NoRedirect).open(request,timeout=25) as result:
                    response=json.loads(result.read(4*1024*1024))
        except HTTPError as exc:
            raise RuntimeError(f'{self.provider} connection test returned HTTP {exc.code}; check key, endpoint region and model access. No generation was submitted.') from None
        except (URLError,TimeoutError):
            raise RuntimeError(f'{self.provider} connection test failed or timed out. No generation was submitted.') from None
        models=response.get('data') if isinstance(response,dict) else None
        if not isinstance(models,list):raise ValueError('Provider returned an invalid model-list response.')
        if self.model not in [row.get('id') for row in models if isinstance(row,dict)]:
            raise ValueError(f'{self.provider} authenticated, but the selected model was not listed. Check the model and endpoint region; no generation was submitted.')
        return {'provider':self.provider,'model':self.model,'base_url':url.rsplit('/models',1)[0],
                'message':'Authenticated; selected model is listed. Generation/JSON support and billing quota were not tested. No generation was submitted.'}

    def json(self, instruction, data):
        if self.ledger:
            # Cover cache lookup, durable intent, network and receipt as one request.
            # A second worker must fail before sending, never use a stale ledger.
            with exclusive(self.ledger.folder/'api-request.lock'):
                self.ledger.reload()
                return self._json(instruction,data)
        return self._json(instruction,data)

    def _json(self, instruction, data):
        payload = {'model':self.model, 'messages':[{'role':'system','content':instruction+' Return one JSON object only.'},
                    {'role':'user','content':compact(data)}], 'response_format':{'type':'json_object'}}
        if self.reference and 'scenes' in data:
            if self._reference_encoded is None:self._reference_encoded=base64.b64encode(reference_preview(self.reference)).decode()
            encoded=self._reference_encoded
            payload['messages'][1]['content']=[{'type':'text','text':compact(data)},
                {'type':'image_url','image_url':{'url':'data:image/jpeg;base64,'+encoded}}]
        if self.provider == 'qwen':
            payload['enable_thinking'] = False
        cap=int(self.settings['ai_request_output_limit'])
        needed=max(256,160*len(data.get('scenes',[]))+128) if 'scenes' in data else max(256,12*len(data.get('units',[]))+128)
        payload['max_completion_tokens' if self.provider=='openai' else 'max_tokens']=min(cap,needed)
        identity=None;response=None
        if self.ledger:identity,response=self.ledger.prepare(self.provider,self.model,self.url,payload)
        if response is not None:
            pass
        elif self.transport:
            try:response = self.transport(self.url, self.key, payload)
            except Exception:
                if self.ledger:self.ledger.failed(identity,True)
                raise
            if self.ledger:self.ledger.complete(identity,response)
        else:
            request = Request(self.url, compact(payload).encode(), headers={'Authorization':'Bearer '+self.key,'Content-Type':'application/json'}, method='POST')
            try:
                with build_opener(ProxyHandler({}),NoRedirect).open(request, timeout=180) as result:
                    response = json.loads(result.read(4*1024*1024))
                if self.ledger:self.ledger.complete(identity,response)
            except HTTPError as exc:
                if self.ledger:self.ledger.failed(identity,exc.code>=500)
                # Never log response bodies: some providers echo API keys or submitted data.
                raise RuntimeError(f'{self.provider} API returned HTTP {exc.code}; verify model (vision input is required for referenced visual prompts), region, credentials, quota and billing. No automatic retry was made.') from None
            except (URLError, TimeoutError,ValueError):
                if self.ledger:self.ledger.failed(identity,True)
                raise RuntimeError('AI API connection failed or timed out. Resume reuses saved planning checkpoints; no automatic retry was made.') from None
        try:
            return json.loads(response['choices'][0]['message']['content'])
        except (KeyError, IndexError, TypeError, ValueError):
            raise ValueError('The selected model did not return the required JSON output. No script text was changed.') from None


def source_units(script):
    """Exact, exhaustive spans; small units prevent excessively long caption lines."""
    if not script.strip() or len(script) > 200000:
        raise ValueError('Enter a nonempty script of at most 200000 characters.')
    units=[]
    for match in re.finditer(r'[^.!?\n]+(?:[.!?]+[\s]*|\n+|$)|[.!?\n]+', script):
        start,end=match.span()
        words=list(re.finditer(r'\S+\s*', script[start:end]))
        if len(words)>8:
            cursor=start
            for offset in range(0,len(words),8):
                finish=start+words[min(offset+7,len(words)-1)].end()
                units.append({'id':len(units)+1,'start':cursor,'end':finish,'text':script[cursor:finish]});cursor=finish
            if cursor<end:
                units[-1]['text']+=script[cursor:end];units[-1]['end']=end
        else:
            units.append({'id':len(units)+1,'start':start,'end':end,'text':script[start:end]})
    if ''.join(u['text'] for u in units)!=script:
        raise ValueError('Could not partition the source script exactly; original script preserved.')
    return units


class ScriptPlanner:
    def __init__(self, api, folder, event=None, check=None):
        self.api,self.folder=api,folder
        self.event=event or (lambda stage:None)
        self.check=check or (lambda:None)
        if isinstance(api,PlannerAPI):api.ledger=UsageLedger(folder,api.settings,api.usage_event)
        if hasattr(api,'retry_event'):api.check=self.check

    def plan(self, script, title):
        units=source_units(script)
        source_identity=hashlib.sha256(json.dumps([script,title],ensure_ascii=False).encode()).hexdigest()
        manifest=read(self.folder/'identity.json')
        if manifest:
            if 'source_sha256' in manifest:
                valid=manifest['source_sha256']==source_identity
            else:
                # Verify old checkpoints with their recorded provider/model before migrating metadata.
                legacy=hashlib.sha256(json.dumps([script,title,manifest.get('provider'),manifest.get('model')],ensure_ascii=False).encode()).hexdigest()
                valid=manifest.get('sha256')==legacy
            if not valid:raise ValueError('Script/title changed after planning. Use a new video project; saved stages were preserved.')
            if not (self.folder/'identity-before-provider-resume.json').exists():
                atomic(self.folder/'identity-before-provider-resume.json',manifest)
        atomic(self.folder/'identity.json',{'source_sha256':source_identity,'provider':self.api.provider,'model':self.api.model})
        segments=read(self.folder/'segments.json',[])
        # Bounded API windows; no LLM can rewrite text, only choose monotonic source-unit endpoints.
        for start in range(0,len(units),96):
            self.check();chunk=units[start:start+96];cache=self.folder/f'boundaries-{start:06d}.json';answer=read(cache)
            if answer is None:
                self.event('Splitting original script into visual lines')
                answer=self.api.json('Group consecutive source units into concise documentary narration lines. Never rewrite text. Return JSON {"end_units":[integer IDs]}. Use every unit in order exactly once; each line ends at the given unit ID. Prefer short meaningful visual scenes, ideally at most 40 words.',{'title':title,'units':[{'id':u['id'],'text':u['text']} for u in chunk]})
            ends=answer.get('end_units',[])
            low,high=chunk[0]['id'],chunk[-1]['id']
            if not ends or any(type(n) is not int for n in ends) or ends!=sorted(set(ends)) or ends[-1]!=high or ends[0]<low or any(n>high for n in ends):
                raise ValueError('AI segmentation failed source-coverage validation. Resume will not accept rewritten or missing text.')
            atomic(cache,answer)
        segments=[];cursor=0
        for start in range(0,len(units),96):
            for end_id in read(self.folder/f'boundaries-{start:06d}.json')['end_units']:
                end=units[end_id-1]['end'];original=script[cursor:end]
                if original.strip():
                    # Keep stored source span exact; only display/caption whitespace is normalized.
                    segments.append({'scene_id':f'{len(segments)+1:03d}','start':cursor,'end':end,'source_text':original,'text':re.sub(r'\s+',' ',original).strip()})
                elif segments:
                    segments[-1]['source_text']+=original;segments[-1]['end']=end
                else:
                    continue
                cursor=end
        if ''.join(s['source_text'] for s in segments)!=script or cursor!=len(script):
            raise ValueError('Segment coverage mismatch; source was not modified.')
        atomic(self.folder/'segments.json',segments)
        prompts=[]
        for start in range(0,len(segments),24):
            self.check();chunk=segments[start:start+24];cache=self.folder/f'prompts-{start:06d}.json'
            old=read(cache)
            if old is not None:
                scenes=old.get('scenes',[])
                if [s.get('scene_id') for s in scenes]!=[s['scene_id'] for s in chunk]:
                    raise ValueError('Saved visual prompts have invalid scene IDs; preserved for review.')
            else:
                ready={}
                for scene in chunk:
                    saved=read(self.folder/'scenes'/(scene['scene_id']+'.json'))
                    if saved:ready[scene['scene_id']]=saved
                missing=[scene for scene in chunk if scene['scene_id'] not in ready]
                if missing:
                    self.event('Writing visual prompts for the selected character')
                    answer=self.api.json('Create one financial-documentary visual prompt per provided scene. Preserve IDs. Illustrate the narration faithfully. Use the attached character image for identity, face, appearance and clothing; never substitute a different character. Follow the supplied style. Return compact JSON {"scenes":[["001","complete visual prompt"]]}. Include concrete imagery, setting, action and camera/framing; no explanations. Do not rewrite narration.',{'title':title,'style':getattr(self.api,'settings',{}).get('visual_style','cinematic editorial art, 16:9, no readable text'),'scenes':[{'scene_id':x['scene_id'],'text':x['text']} for x in missing]})
                    expected={x['scene_id'] for x in missing};received=set()
                    for row in answer.get('scenes',[]):
                        if isinstance(row,list) and len(row)==2:row={'scene_id':row[0],'prompt':row[1]}
                        if not isinstance(row,dict) or row.get('scene_id') not in expected or row['scene_id'] in received or not isinstance(row.get('prompt'),str) or not row['prompt'].strip() or len(row['prompt'])>20000:
                            raise ValueError('AI visual prompts have invalid/duplicate scene IDs or prompts.')
                        received.add(row['scene_id']);ready[row['scene_id']]=row
                        atomic(self.folder/'scenes'/(row['scene_id']+'.json'),row)
                    if received!=expected:
                        raise ValueError('AI visual prompts have missing scene IDs. Completed prompts were saved; resume requests only missing scenes.')
                scenes=[ready[x['scene_id']] for x in chunk]
                atomic(cache,{'scenes':scenes})
            if any(not isinstance(row.get('prompt'),str) or not row['prompt'].strip() or len(row['prompt'])>20000 for row in scenes):
                raise ValueError('Saved visual prompts are invalid; preserved for review.')
            prompts.extend(scenes)
        atomic(self.folder/'prompts.json',prompts)
        return segments,prompts


def make_planner(settings,transport=None):
    if settings['provider']=='gemini':
        from .gemini import GeminiAPI
        return GeminiAPI(settings,transport=transport)
    return PlannerAPI(settings,transport=transport)

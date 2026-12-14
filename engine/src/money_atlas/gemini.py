"""Google Gemini native REST provider, using the existing planner/cache contract."""
from __future__ import annotations
import base64
import json
import os
from pathlib import Path
import re
import time
from urllib.request import Request,build_opener,ProxyHandler
from urllib.error import HTTPError,URLError
from .planning import PlannerAPI,NoRedirect,reference_preview
from .api_usage import compact
from .gemini_keys import GeminiKeys,GeminiUnavailable,classify_error

BASE='https://generativelanguage.googleapis.com/v1beta'


def key_state_path(settings):
    if settings.get('_gemini_state_path'):return Path(settings['_gemini_state_path'])
    from .secure_settings import SettingsStore
    return SettingsStore().path.with_name('gemini-state.json')


class GeminiAPI(PlannerAPI):
    def __init__(self,settings,transport=None,clock=time.time,sleeper=time.sleep):
        from .secure_settings import DEFAULTS
        self.settings=dict(DEFAULTS,**settings);self.provider='gemini';self.model=self.settings['gemini_model'].removeprefix('models/').strip()
        if self.settings['rtk_proxy_enabled']:raise ValueError('RTK proxy routing is disabled.')
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,179}',self.model):raise ValueError('Enter a valid Gemini model ID in Settings.')
        self.url=BASE+'/models/'+self.model+':generateContent';self.reference=self.settings.get('character_reference')
        self.ledger=None;self.usage_event=None;self.key_event=lambda status:None;self._reference_encoded=None;self.transport=transport
        self.sleeper=sleeper;self.check=lambda:None;self.retry_event=lambda state:None;self._local_retry={}
        self.keys=GeminiKeys(self.settings,key_state_path(self.settings),clock)

    def _call(self,key,payload):
        url=self.url if payload is not None else BASE+'/models/'+self.model
        if self.transport:return self.transport(url,key,payload)
        request=Request(url,None if payload is None else compact(payload).encode(),headers={'x-goog-api-key':key,'Content-Type':'application/json'},method='GET' if payload is None else 'POST')
        with build_opener(ProxyHandler({}),NoRedirect).open(request,timeout=25 if payload is None else 180) as result:
            return json.loads(result.read(4*1024*1024))

    def _notify_keys(self):self.key_event(self.keys.public())

    def _retry_row(self,identity):
        return self.ledger.current(identity) if self.ledger else self._local_retry

    def _wait_retry(self,identity):
        row=self._retry_row(identity)
        target=max(row['retry_at'],self.keys.state.get('global_until',0))
        while True:
            self.check();remaining=max(0,target-self.keys.clock())
            self.retry_event({'status':'waiting','request_id':identity,'attempt':row['retry_503_count'],'max_retries':3,'next_retry_at':target,'remaining_seconds':remaining})
            if remaining<=0:break
            self.sleeper(min(1.,remaining))
        if self.ledger:self.ledger.begin_retry(identity)
        else:row.update(status='pending',retry_at=None,last_http_status=None)
        self.retry_event({'status':'retrying','request_id':identity,'attempt':row['retry_503_count'],'max_retries':3,'next_retry_at':None})

    def _perform(self,payload,identity=None,only=None):
        attempted=[]
        while len(attempted)<6:
            row=self._retry_row(identity) if payload is not None else None
            pinned=None
            if row and row.get('status')=='retry_wait':
                pinned=row['retry_key'];self._wait_retry(identity)
            number=self.keys.select(attempted,pinned or only)
            if number is None:raise self.keys.unavailable()
            key=self.settings[f'gemini_key_{number}'];self.keys.start(number);self._notify_keys()
            try:
                response=self._call(key,payload)
            except HTTPError as exc:
                try:body=exc.read(65536)
                except Exception:body=b''
                kind,delay,reason=classify_error(exc.code,exc.headers,body,self.keys.clock())
                if kind=='service' and payload is not None:
                    row=self._retry_row(identity);count=row.get('retry_503_count',0) if row else 0
                    delay=max(delay,(30,60,120)[min(count,2)])
                    self.keys.error(number,'service',delay,reason);self._notify_keys()
                    if self.ledger:scheduled=self.ledger.schedule_503(identity,number,delay,self.keys.clock())
                    else:
                        scheduled=count<3
                        self._local_retry.update(status='retry_wait' if scheduled else 'retry_exhausted',retry_503_count=count+1 if scheduled else count,retry_at=self.keys.clock()+delay,retry_key=number)
                    if scheduled:continue
                    reason='Gemini HTTP 503: automatic retries exhausted (30, 60 and 120 seconds). Production paused; use Retry Request to start a new bounded retry cycle.'
                    self.retry_event({'status':'exhausted','request_id':identity,'attempt':3,'max_retries':3,'next_retry_at':None})
                    raise self.keys.unavailable(reason) from None
                self.keys.error(number,kind,delay,reason);self._notify_keys()
                if kind=='credential' and only is None:attempted.append(number);continue
                if kind=='configuration':raise RuntimeError(reason) from None
                raise self.keys.unavailable(reason,uncertain=kind=='unknown') from None
            except (URLError,TimeoutError,ValueError,OSError):
                self.keys.error(number,'unknown',300.,'Gemini connection failed or timed out; the request outcome is uncertain. No resubmission.')
                self._notify_keys();raise self.keys.unavailable('Gemini request outcome is uncertain; use Retry Request after reviewing the duplicate-charge warning.',uncertain=True) from None
            if not isinstance(response,dict):
                self.keys.error(number,'unknown',300.,'Gemini returned an invalid response; no resubmission.')
                raise self.keys.unavailable(uncertain=True) from None
            if payload is None:
                if response.get('name')!='models/'+self.model or 'generateContent' not in response.get('supportedGenerationMethods',[]):
                    self.keys.error(number,'configuration',60.,'Gemini model is not available for generateContent. Verify the configured model.')
                    raise RuntimeError('Gemini metadata did not confirm this model supports generateContent. No generation was submitted.')
                self.keys.success(number,response,test=True)
            else:
                response=dict(response,_money_atlas_key_number=number,_money_atlas_key_id=self.keys.state['keys'][str(number)]['fingerprint'])
                if self.ledger:self.ledger.complete(identity,response)
                self.keys.success(number,response,identity);self.retry_event(None)
            self._notify_keys();return response,number
        raise self.keys.unavailable('All configured Gemini credentials were rejected; waiting for cooldown or corrected credentials.')

    def test_connection(self,key_number=None):
        if key_number is not None and (type(key_number) is not int or key_number not in range(1,7)):raise ValueError('Choose Gemini key number 1–6.')
        with self.keys.guard():
            _,number=self._perform(None,only=key_number)
            return {'provider':'gemini','model':self.model,'base_url':BASE,'key_number':number,'keys':self.keys.public(),
                'message':f'Key {number} authenticated; model metadata confirms generateContent. Generation quota and structured output were not tested. No generation was submitted.'}

    def _json(self,instruction,data):
        if 'units' in data:
            schema={'type':'OBJECT','properties':{'end_units':{'type':'ARRAY','items':{'type':'INTEGER'}}},'required':['end_units']}
        else:
            schema={'type':'OBJECT','properties':{'scenes':{'type':'ARRAY','items':{'type':'OBJECT','properties':{'scene_id':{'type':'STRING'},'prompt':{'type':'STRING'}},'required':['scene_id','prompt']}}},'required':['scenes']}
        text=instruction.replace('Return compact JSON {"scenes":[["001","complete visual prompt"]]}.','Return scenes as objects with scene_id and prompt fields.')+' Return only JSON matching the supplied response schema; use scene_id and prompt object fields for scenes.'
        parts=[{'text':compact(data)}]
        if 'scenes' in data and self.reference:
            if self._reference_encoded is None:self._reference_encoded=base64.b64encode(reference_preview(self.reference)).decode()
            parts.append({'inlineData':{'mimeType':'image/jpeg','data':self._reference_encoded}})
        needed=max(256,160*len(data.get('scenes',[]))+128) if 'scenes' in data else max(256,12*len(data.get('units',[]))+128)
        payload={'systemInstruction':{'parts':[{'text':text}]},'contents':[{'role':'user','parts':parts}],
                 'generationConfig':{'responseMimeType':'application/json','responseSchema':schema,'maxOutputTokens':min(int(self.settings['ai_request_output_limit']),needed)}}
        identity=None;cached=None
        # A confirmed response is reusable even while all credentials are cooling down.
        if self.ledger:
            import hashlib
            identity=hashlib.sha256(compact([self.provider,self.url,payload]).encode()).hexdigest();cached=self.ledger.response(identity)
        if cached is not None:
            number=cached.get('_money_atlas_key_number')
            if number in range(1,7):
                with self.keys.guard(recover=True):
                    if cached.get('_money_atlas_key_id')==self.keys.state['keys'][str(number)]['fingerprint']:self.keys.success(number,cached,identity)
            response=cached
        else:
            with self.keys.guard():
                previous=self.ledger.current(identity) if self.ledger else None
                if previous and previous.get('status')=='retry_exhausted':
                    raise self.keys.unavailable('Gemini HTTP 503 automatic retries are exhausted. Use Retry Request to start a new bounded cycle.')
                if not (previous and previous.get('status')=='retry_wait') and self.keys.select() is None:raise self.keys.unavailable()
                if self.ledger:identity,cached=self.ledger.prepare(self.provider,self.model,self.url,payload)
                try:response,_=self._perform(payload,identity)
                except GeminiUnavailable as exc:
                    if self.ledger and self.ledger.current(identity)['status']=='pending':self.ledger.failed(identity,exc.uncertain)
                    raise
                except RuntimeError:
                    if self.ledger and self.ledger.current(identity)['status']=='pending':self.ledger.failed(identity,False)
                    raise
        try:
            candidate=response['candidates'][0]
            if candidate.get('finishReason')!='STOP':raise ValueError()
            content=''.join(part.get('text','') for part in candidate['content']['parts'] if not part.get('thought'))
            value=json.loads(content)
            if not isinstance(value,dict):raise ValueError()
            return value
        except (KeyError,IndexError,TypeError,ValueError):
            raise ValueError('Gemini did not return complete valid structured JSON (possibly safety filtering or output limit). Response and completed work were preserved; no retry was submitted.') from None

"""Per-video accounting from provider-reported usage; no tokenizer or proxy dependency."""
from __future__ import annotations
import hashlib,json,time
from .flow.batch import atomic,read,exclusive


def compact(value):return json.dumps(value,ensure_ascii=False,separators=(',',':'))


def measured_usage(response):
    if isinstance(response,dict) and isinstance(response.get('usageMetadata'),dict):
        raw=response['usageMetadata']
        def count(key):
            value=raw.get(key);return value if type(value) is int and value>=0 else None
        incoming=count('promptTokenCount');candidate=count('candidatesTokenCount');thought=count('thoughtsTokenCount') or 0
        return {'input_tokens':incoming,'output_tokens':None if candidate is None else candidate+thought,
                'cached_input_tokens':min(count('cachedContentTokenCount') or 0,incoming or 0)}
    raw=response.get('usage',{}) if isinstance(response,dict) else {}
    if not isinstance(raw,dict):raw={}
    def number(*names):
        for name in names:
            value=raw.get(name)
            if type(value) is int and value>=0:return value
        return None
    incoming=number('prompt_tokens','input_tokens');outgoing=number('completion_tokens','output_tokens')
    details=raw.get('prompt_tokens_details') or raw.get('input_tokens_details') or {}
    cached=details.get('cached_tokens',raw.get('prompt_cache_hit_tokens',0))
    if type(cached) is not int or cached<0:cached=0
    return {'input_tokens':incoming,'output_tokens':outgoing,'cached_input_tokens':min(cached,incoming or 0)}


class UsageLedger:
    def __init__(self,folder,settings,event=None):
        self.folder=folder;self.file=folder/'api-usage.json';self.settings=settings;self.event=event or (lambda summary:None)
        with exclusive(self.folder/'api-request.lock'):
            self.reload()

    def response(self,identity):
        path=self.folder/'responses'/(identity+'.json')
        response=read(path)
        if response is not None:return response
        staged=list(path.parent.glob(path.name+'.*.pending'))
        if not staged:return None
        valid=[]
        for file in staged:
            try:
                value=read(file)
                if isinstance(value,dict) and (isinstance(value.get('choices'),list) or isinstance(value.get('candidates'),list) or isinstance(value.get('promptFeedback'),dict)):valid.append(value)
            except (ValueError,OSError):pass
        if not valid or len({compact(value) for value in valid})!=1:
            raise RuntimeError('An incomplete or conflicting staged AI response needs manual review; no API request was repeated.')
        atomic(path,valid[0])  # promote only an immutable, identical response; retain evidence
        return valid[0]

    def reload(self):
        self.state=read(self.file,{'version':1,'requests':[], 'historical_usage_unavailable':any(self.folder.glob('boundaries-*.json'))})
        # Called under the request lock, so no live request can be mistaken for a crash.
        for row in self.state['requests']:
            if row['status'] in {'pending','unknown'}:
                response=self.response(row['id'])
                if response is not None:row.update(status='completed',usage=measured_usage(response))
                else:row['status']='unknown'
        self.flush()

    def totals(self):
        rows=self.state['requests'];incoming=outgoing=cached=reserved_in=reserved_out=0;cost=0.;unknown_usage=unknown_cost=0
        for row in rows:
            u=row.get('usage',{});i=u.get('input_tokens');o=u.get('output_tokens');c=u.get('cached_input_tokens',0)
            incoming+=i or 0;outgoing+=o or 0;cached+=c
            reserved_in+=(i if i is not None else row['input_reservation'])+row.get('extra_input_reservation',0)
            reserved_out+=(o if o is not None else row['output_reservation'])+row.get('extra_output_reservation',0)
            if i is None or o is None:unknown_usage+=1
            unknown_usage+=row.get('extra_retry_attempts',0)
            rates=row['rates'];known=i is not None and o is not None and rates['input'] is not None and rates['output'] is not None
            if known:
                cache_rate=rates['cached'] if rates['cached'] is not None else rates['input']
                cost+=((i-c)*rates['input']+c*cache_rate+o*rates['output'])/1_000_000
            else:unknown_cost+=1
            if row.get('extra_retry_attempts'):unknown_cost+=1
        return {'input_tokens':incoming,'output_tokens':outgoing,'cached_input_tokens':cached,'requests':len(rows),
                'unmeasured_requests':unknown_usage,'estimated_usd':round(cost,8),'cost_complete':unknown_cost==0,
                'input_budget_used':reserved_in,'output_budget_used':reserved_out,
                'input_budget':int(self.settings['ai_input_token_budget']),'output_budget':int(self.settings['ai_output_token_budget']),
                'historical_usage_unavailable':self.state.get('historical_usage_unavailable',False),'unknown_outcomes':sum(row['status']=='unknown' for row in rows)}

    def flush(self):
        self.state['summary']=self.totals();atomic(self.file,self.state);self.event(self.state['summary'])

    def prepare(self,provider,model,url,payload):
        identity=hashlib.sha256(compact([provider,url,payload]).encode()).hexdigest()
        cached=self.response(identity)
        if cached is not None:
            if self.state.get('manual_retry',{}).get('request_id')==identity:
                self.state.pop('manual_retry',None);self.flush()
            return identity,cached
        authorization=self.state.get('manual_retry')
        if authorization and authorization['request_id']!=identity:
            raise RuntimeError('The authorized retry does not match this request. Restore its original provider/model/settings before retrying.')
        waiting=next((row for row in reversed(self.state['requests']) if row['id']==identity and row['status']=='retry_wait'),None)
        if any(row['status'] in {'unknown','pending'} for row in self.state['requests']):
            raise RuntimeError('A prior AI request has an uncertain outcome. Review api-usage.json before sending another request; it was not automatically repeated.')
        if waiting is not None:return identity,None
        # Text UTF-8 bytes + message overhead is a deliberately conservative reservation,
        # not a claimed tokenizer measurement. Vision tokens vary by model: reserve 8192.
        text='';vision=False
        if 'contents' in payload:
            for content in [payload.get('systemInstruction',{}),*payload['contents']]:
                for part in content.get('parts',[]):
                    text+=part.get('text','');vision=vision or 'inlineData' in part
            output=payload['generationConfig']['maxOutputTokens']
        else:
            for message in payload['messages']:
                content=message['content']
                if isinstance(content,str):text+=content
                else:
                    for part in content:
                        if part['type']=='text':text+=part['text']
                        elif part['type']=='image_url':vision=True
            output=payload.get('max_completion_tokens',payload.get('max_tokens'))
        estimated=len(text.encode())+256+(8192 if vision else 0);total=self.totals()
        if total['input_budget_used']+estimated>int(self.settings['ai_input_token_budget']) or total['output_budget_used']+output>int(self.settings['ai_output_token_budget']):
            raise RuntimeError('AI token budget would be exceeded. Completed planning is preserved. Increase API Usage limits in Settings to resume.')
        rates={}
        for kind in ('input','output','cached'):
            value=self.settings.get(provider+'_'+kind+'_usd_per_million','')
            rates[kind]=float(value) if value!='' else None
        self.state['requests'].append({'id':identity,'provider':provider,'model':model,'base_url':url.rsplit('/chat/completions',1)[0],
            'status':'pending','started':time.time(),'input_reservation':estimated,'output_reservation':output,'rates':rates})
        self.state.pop('manual_retry',None)
        self.flush();return identity,None

    def complete(self,identity,response):
        atomic(self.folder/'responses'/(identity+'.json'),response)
        row=next(row for row in reversed(self.state['requests']) if row['id']==identity and row['status']=='pending')
        row.update(status='completed',usage=measured_usage(response));self.flush()

    def failed(self,identity,uncertain):
        row=next(row for row in reversed(self.state['requests']) if row['id']==identity and row['status']=='pending')
        row['status']='unknown' if uncertain else 'failed';self.flush()


    def current(self,identity):
        return next((row for row in reversed(self.state['requests']) if row['id']==identity),None)

    def schedule_503(self,identity,number,delay,now):
        row=self.current(identity);count=row.get('retry_503_count',0)
        row.setdefault('http_errors',[]).append({'http_status':503,'at':now,'key_number':number})
        row['last_http_status']=503
        if count>=3:
            row.update(status='retry_exhausted',retry_at=None);self.flush();return False
        row.update(status='retry_wait',retry_503_count=count+1,retry_at=now+delay,retry_key=number)
        self.flush();return True

    def begin_retry(self,identity):
        row=self.current(identity);total=self.totals()
        if total['input_budget_used']+row['input_reservation']>int(self.settings['ai_input_token_budget']) or total['output_budget_used']+row['output_reservation']>int(self.settings['ai_output_token_budget']):
            raise RuntimeError('AI token budget prevents this retry. Increase API Usage limits in Settings; completed work is preserved.')
        row['extra_input_reservation']=row.get('extra_input_reservation',0)+row['input_reservation']
        row['extra_output_reservation']=row.get('extra_output_reservation',0)+row['output_reservation']
        row['extra_retry_attempts']=row.get('extra_retry_attempts',0)+1
        row.update(status='pending',last_http_status=None,retry_at=None)
        self.flush()

    def authorize_retry(self,identity,acknowledge):
        if acknowledge is not True:raise ValueError('Acknowledge the duplicate-charge warning before retrying an uncertain request.')
        with exclusive(self.folder/'api-request.lock'):
            self.reload();row=self.current(identity)
            if row is None:raise ValueError('The selected request no longer exists.')
            if self.response(identity) is not None:
                row.update(status='completed',usage=measured_usage(self.response(identity)));self.flush();return {'cached':True}
            if row['status'] not in {'unknown','retry_exhausted'}:raise ValueError('Only an uncertain or exhausted request can be explicitly retried.')
            row['previous_status']=row['status'];row['status']='authorized_unknown' if row['status']=='unknown' else 'authorized_exhausted'
            row['retry_acknowledged_at']=time.time()
            self.state['manual_retry']={'request_id':identity,'acknowledged_at':time.time()}
            self.flush();return {'cached':False,'request_id':identity}

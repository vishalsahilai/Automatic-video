"""Persistent, conservative Gemini credential selection. Never rotates around quotas."""
from __future__ import annotations
from contextlib import contextmanager
from email.utils import parsedate_to_datetime
import hashlib
import json
from pathlib import Path
import re
import time
import uuid
from .checkpoints import atomic,read
from .flow.batch import exclusive


class GeminiUnavailable(RuntimeError):
    def __init__(self,reason,interruption_id,next_retry=None,uncertain=False):
        super().__init__(reason);self.interruption_id=interruption_id;self.next_retry=next_retry;self.uncertain=uncertain


def retry_seconds(headers,details,now):
    delay=0.
    raw=(headers or {}).get('Retry-After') or (headers or {}).get('retry-after')
    if raw:
        try:delay=max(0.,float(raw))
        except (ValueError,TypeError):
            try:delay=max(0.,parsedate_to_datetime(str(raw)).timestamp()-now)
            except (ValueError,TypeError,OverflowError):pass
    for item in details:
        if isinstance(item,dict) and str(item.get('@type','')).endswith('/google.rpc.RetryInfo'):
            match=re.fullmatch(r'([0-9]+(?:\.[0-9]+)?)s',str(item.get('retryDelay','')))
            if match:delay=max(delay,float(match[1]))
    return delay if delay==delay and delay!=float('inf') else 86400.


def classify_error(code,headers,body,now):
    # Never return or persist provider messages, URLs, arbitrary detail fields or keys.
    try:error=json.loads(body).get('error',{});details=error.get('details',[])
    except (ValueError,TypeError,AttributeError):details=[]
    if not isinstance(details,list):details=[]
    reasons={row.get('reason') for row in details if isinstance(row,dict) and isinstance(row.get('reason'),str)}
    delay=retry_seconds(headers,details,now)
    if code==401 or (code in {400,403} and reasons & {'API_KEY_INVALID','API_KEY_EXPIRED'}):
        return 'credential',max(300.,delay),f'Gemini HTTP {code}: credential invalid or expired.'
    if code==429:
        daily=any('perday' in json.dumps(row).lower().replace('_','') or 'per_day' in json.dumps(row).lower() for row in details if isinstance(row,dict) and 'QuotaFailure' in str(row.get('@type','')))
        return 'shared',max(86400. if daily else 60.,delay),'Gemini HTTP 429: shared project quota/rate limit; all credentials are cooling down.'
    if code in {402,403}:
        return 'shared',max(3600.,delay),f'Gemini HTTP {code}: project access, restrictions or billing requires review; no key rotation.'
    if code==503:
        if any('QuotaFailure' in str(row.get('@type','')) for row in details if isinstance(row,dict)):
            kind,quota_delay,quota_reason=classify_error(429,headers,body,now)
            return kind,quota_delay,quota_reason.replace('HTTP 429','HTTP 503')
        return 'service',delay,'Gemini HTTP 503: service unavailable.'
    if code>=500 or code in {408,499}:
        return 'unknown',max(60.,delay),f'Gemini HTTP {code}: request outcome uncertain; no automatic resubmission.'
    return 'configuration',max(60.,delay),f'Gemini HTTP {code}: verify model and request configuration; no automatic retry.'


class GeminiKeys:
    def __init__(self,settings,path,clock=time.time):
        self.settings=settings;self.path=Path(path);self.lock=self.path.with_suffix('.worker.lock');self.clock=clock
        self.state=None

    def load(self):
        state=read(self.path,{'version':1,'active_key':1,'global_until':0,'global_error':'','keys':{},'interruption_id':None})
        for number in range(1,7):
            key=self.settings.get(f'gemini_key_{number}','');fingerprint=hashlib.sha256(key.encode()).hexdigest() if key else ''
            old=state['keys'].get(str(number),{})
            if old.get('fingerprint')!=fingerprint:
                state['keys'][str(number)]={'fingerprint':fingerprint,'status':'untested' if key else 'not_configured','cooldown_until':0,
                    'last_error':'','requests':0,'errors':0,'input_tokens':0,'output_tokens':0,'cached_input_tokens':0,'receipts':[]}
        self.state=state;return state

    def save(self):atomic(self.path,self.state)

    @contextmanager
    def guard(self,recover=False):
        with exclusive(self.lock):
            self.load()
            if not recover:
                stale=[n for n,row in self.state['keys'].items() if row['status']=='in_flight']
                for number in stale:self.error(int(number),'unknown',300.,'A previous Gemini request was interrupted; review its outcome before retrying.')
            yield

    def public(self):
        if self.state is None:self.load()
        now=self.clock();global_block=self.state['global_until']>now;seen=set();rows=[]
        for number in range(1,7):
            row=self.state['keys'][str(number)];configured=bool(row['fingerprint']);duplicate=configured and row['fingerprint'] in seen
            if configured:seen.add(row['fingerprint'])
            until=max(row['cooldown_until'],self.state['global_until'])
            status='duplicate' if duplicate else ('cooldown' if configured and until>now else row['status'])
            if configured and not duplicate and until<=now and status in {'cooldown','unknown'}:status='eligible'
            rows.append({'number':number,'configured':configured,'status':status,'eligible':configured and not duplicate and until<=now and row['status']!='in_flight',
                'cooldown_until':until,'error':self.state['global_error'] if global_block else row['last_error'],
                **{key:row.get(key,0) for key in ('requests','errors','input_tokens','output_tokens','cached_input_tokens')}})
        return {'active_key':self.state['active_key'],'keys':rows,'global_cooldown_until':self.state['global_until'],
                'global_error':self.state['global_error'] if global_block else ''}

    def select(self,attempted=(),only=None):
        eligible={row['number'] for row in self.public()['keys'] if row['eligible'] and row['number'] not in attempted}
        if only is not None:return only if only in eligible else None
        start=self.state['active_key']
        for offset in range(6):
            number=(start-1+offset)%6+1
            if number in eligible:return number
        return None

    def unavailable(self,reason=None,uncertain=False):
        if not self.state.get('interruption_id'):self.state['interruption_id']=uuid.uuid4().hex
        self.save();rows=self.public()['keys'];times=[row['cooldown_until'] for row in rows if row['configured'] and row['cooldown_until']>self.clock()]
        return GeminiUnavailable(reason or self.public()['global_error'] or 'No eligible Gemini credentials. Configure a key or wait for its cooldown.',self.state['interruption_id'],min(times) if times else None,uncertain=uncertain)

    def start(self,number):
        self.state['active_key']=number;row=self.state['keys'][str(number)];row['status']='in_flight';row['requests']+=1;self.save()

    def error(self,number,kind,delay,reason):
        row=self.state['keys'][str(number)];row.update(status='unknown' if kind=='unknown' else 'cooldown',cooldown_until=self.clock()+delay,last_error=reason);row['errors']+=1
        if kind!='credential':
            self.state['global_until']=max(self.state['global_until'],self.clock()+delay);self.state['global_error']=reason
        else:self.state['active_key']=number%6+1
        self.save()

    def success(self,number,response,identity=None,test=False):
        from .api_usage import measured_usage
        row=self.state['keys'][str(number)];row.update(status='available',cooldown_until=0,last_error='');self.state['active_key']=number
        if not test:
            usage=measured_usage(response)
            if identity and identity not in row['receipts']:
                for name in ('input_tokens','output_tokens','cached_input_tokens'):row[name]+=usage.get(name) or 0
                row['receipts'].append(identity)
            self.state['interruption_id']=None
        self.save()

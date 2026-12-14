"""Narrow, evidence-based migration for the former explicit-503 unknown-state bug."""
import hashlib,json,re,time
from pathlib import Path
from .checkpoints import atomic,read
from .flow.batch import exclusive
from .api_usage import UsageLedger
from .secure_settings import DEFAULTS


def repair_legacy_503(project):
    root=Path(project);folder=root/'automation';file=folder/'planning/api-usage.json'
    with exclusive(folder/'worker.lock'):
        state=read(folder/'job.json');ledger=read(file)
        unknown=[row for row in ledger['requests'] if row['status']=='unknown']
        if len(unknown)!=1 or unknown[0] is not ledger['requests'][-1] or unknown[0]['provider']!='gemini':
            raise ValueError('Repair requires exactly one latest unknown Gemini request; no project changes were made.')
        row=unknown[0];evidence=[]
        for line_number,line in enumerate((root/'logs/studio.jsonl').read_text(encoding='utf8').splitlines(),1):
            try:item=json.loads(line)
            except ValueError:continue
            if (item.get('type')=='automation' and item.get('status')=='paused' and item.get('error')=='Gemini HTTP 503: request outcome uncertain; no automatic resubmission.'
                and item.get('api_usage',{}).get('requests')==len(ledger['requests']) and item.get('api_usage',{}).get('unknown_outcomes')==1
                and row['started']<=item.get('updated',0)<=row['started']+360):
                evidence.append((line_number,item))
        if not evidence:raise ValueError('No unambiguous explicit HTTP 503 evidence; use the warned Retry Request action instead.')
        receipt=folder/'planning/responses'/(row['id']+'.json')
        if receipt.exists() or list(receipt.parent.glob(receipt.name+'.*.pending')):raise ValueError('A response exists; reconcile its receipt instead of authorizing another API request.')
        line_number,item=evidence[-1];number=item.get('active_ai',{}).get('active_key')
        if number not in range(1,7):raise ValueError('503 evidence does not identify the active key.')
        script=root/'input/script.txt';reference=Path(state['preferences']['character_reference'])
        if hashlib.sha256(script.read_bytes()).hexdigest()!=state['script_sha256'] or hashlib.sha256(reference.read_bytes()).hexdigest()!=state['reference_sha256']:
            raise ValueError('Original script/reference integrity mismatch; manual review is required.')
        retry_at=max(item['updated']+30,item.get('gemini_keys',{}).get('global_cooldown_until',0))
        audit={'request_id':row['id'],'log_line':line_number,'http_status':503,'repaired_at':time.time(),'network_requests':0,
               'job_before_sha256':hashlib.sha256((folder/'job.json').read_bytes()).hexdigest(),'ledger_before_sha256':hashlib.sha256(file.read_bytes()).hexdigest()}
        atomic(folder/'503-recovery.json',audit)
        row.update(status='retry_wait',last_http_status=503,retry_503_count=1,retry_at=retry_at,retry_key=number,legacy_503_evidence={'log_line':line_number,'at':item['updated']})
        row.setdefault('http_errors',[]).append({'http_status':503,'at':item['updated'],'key_number':number,'legacy_evidence':True})
        counter=UsageLedger.__new__(UsageLedger);counter.state=ledger;counter.settings=dict(DEFAULTS,**state['preferences']);ledger['summary']=counter.totals()
        atomic(file,ledger)
        state.update(status='paused',error=None,api_usage=ledger['summary'],gemini_interruption=None,
            gemini_retry={'status':'waiting','request_id':row['id'],'attempt':1,'max_retries':3,'next_retry_at':retry_at,'remaining_seconds':max(0,retry_at-time.time())})
        atomic(folder/'job.json',state)
        return audit

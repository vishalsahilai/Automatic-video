"""Offline checkpoint setup/authorization for the packaged recovery UI test."""
import json,sys
from pathlib import Path
from money_atlas.secure_settings import SettingsStore
from money_atlas.api_usage import UsageLedger
from money_atlas.automation import VideoWorkflow
from money_atlas.config import Settings
from money_atlas.checkpoints import read,atomic
import time
root=Path(sys.argv[2]);store=SettingsStore();folder=root/'automation';workflow=VideoWorkflow(root,Path.cwd(),Settings(),store)
if sys.argv[1]=='seed':
    ledger=UsageLedger(folder/'planning',store.load());identity,_=ledger.prepare('gemini','gemini-offline-test','https://generativelanguage.googleapis.com/v1beta/models/gemini-offline-test:generateContent',{'messages':[{'role':'user','content':'Offline uncertain request'}],'max_tokens':256})
    ledger.failed(identity,True);state=read(folder/'job.json');state.update(status='paused',stage='Writing visual prompts',gemini_retry={'status':'waiting','attempt':1,'max_retries':3,'next_retry_at':time.time()+40,'request_id':identity})
    atomic(folder/'job.json',state);print(json.dumps({'request_id':identity}))
else:
    workflow.retry_request(sys.argv[3],True);print(json.dumps({'automation':workflow.status()}))

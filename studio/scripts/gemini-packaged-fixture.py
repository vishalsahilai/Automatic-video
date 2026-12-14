"""Offline packaged-runtime fixture: encrypted vault + native Gemini mock only."""
import io,json,sys
from pathlib import Path
from urllib.error import HTTPError
from money_atlas.secure_settings import SettingsStore
from money_atlas.gemini import GeminiAPI
from money_atlas.planning import ScriptPlanner
store=SettingsStore();settings=store.load();calls=[]
def transport(url,key,payload):
    calls.append({'key_number':next(n for n in range(1,7) if settings.get(f'gemini_key_{n}')==key),'metadata':payload is None})
    if key!=settings['gemini_key_6']:
        raise HTTPError(url,400,'offline invalid credential',{},io.BytesIO(b'{"error":{"details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}]}}'))
    if payload is None:return {'name':'models/'+settings['gemini_model'],'supportedGenerationMethods':['generateContent']}
    data=json.loads(payload['contents'][0]['parts'][0]['text'])
    content={'end_units':[u['id'] for u in data['units']]} if 'units' in data else {'scenes':[{'scene_id':row['scene_id'],'prompt':'Detailed selected character in a financial documentary scene: '+row['text']} for row in data['scenes']]}
    return {'candidates':[{'finishReason':'STOP','content':{'parts':[{'text':json.dumps(content)}]}}], 'usageMetadata':{'promptTokenCount':100,'candidatesTokenCount':20,'thoughtsTokenCount':5,'cachedContentTokenCount':30}}
api=GeminiAPI(settings,transport=transport)
if sys.argv[1]=='test':
    key_number=int(sys.argv[2]) if len(sys.argv)>2 and sys.argv[2]!='0' else None
    result={'connection':api.test_connection(key_number)}
else:
    lines,prompts=ScriptPlanner(api,store.path.parent/'gemini-offline-planning').plan('First original line. Second original line.','Gemini UI fixture')
    result={'lines':len(lines),'prompts':len(prompts),'keys':api.keys.public()}
result.update(mock_calls=calls,external_requests=0);print(json.dumps(result))

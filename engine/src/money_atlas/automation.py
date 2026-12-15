"""Title + script -> resumable local production; no coding-agent runtime."""
from __future__ import annotations
import hashlib
import json
from pathlib import Path
import re
import shutil
import time
import uuid
from .flow.batch import FlowBatch, atomic, digest, exclusive, read
from .flow.factory import make_provider
from .planning import PlannerAPI, ScriptPlanner,make_planner
from .gemini_keys import GeminiUnavailable
from .secure_settings import SECRETS


class WorkflowStopped(RuntimeError):
    pass


def create_video(workspace, title, script, preferences):
    title=title.strip()
    if not title or len(title)>200 or not script.strip() or len(script)>200000:
        raise ValueError('Enter a title (1–200 characters) and complete script (up to 200000 characters).')
    reference=Path(preferences['character_reference']).resolve(strict=True) if preferences.get('character_reference') else None
    from .planning import reference_preview
    if reference:reference_preview(reference)  # Validate before creating files.
    if reference and reference.suffix.lower() not in {'.png','.jpg','.jpeg','.webp'}:
        raise ValueError('Choose a PNG, JPEG or WebP character reference in Settings.')
    name='MA_'+uuid.uuid4().hex[:12]
    root=Path(workspace).resolve()/name
    (root/'input/images').mkdir(parents=True,exist_ok=False)
    (root/'automation').mkdir()
    (root/'input/script.txt').write_text(script,encoding='utf8',newline='')
    ref=root/'automation'/('character-reference'+reference.suffix.lower()) if reference else None
    if ref:shutil.copy2(reference,ref)
    # No credentials or webhook URLs in project metadata.
    frozen={k:v for k,v in preferences.items() if k not in SECRETS and k not in {'slack_enabled'}}
    frozen['character_reference']=str(ref) if ref else ''
    job={'version':1,'id':name,'title':title,'script_sha256':hashlib.sha256(script.encode()).hexdigest(),
         'reference_sha256':digest(ref) if ref else None,'preferences':frozen,'status':'ready','stage':'ready',
         'progress':0,'error':None,'created':time.time(),'approved':False}
    atomic(root/'automation/job.json',job)
    return root


class VideoWorkflow:
    def __init__(self, project, engine, base_settings, store, *, event=None, planner_factory=make_planner,
                 provider_factory=make_provider, pipeline_factory=None, notifier=None):
        self.root=Path(project).resolve();self.engine=Path(engine).resolve();self.base=base_settings;self.store=store
        self.folder=self.root/'automation';self.file=self.folder/'job.json';self.lock=self.folder/'worker.lock'
        self.event=event or (lambda state:None);self.planner_factory=planner_factory;self.provider_factory=provider_factory
        self.pipeline_factory=pipeline_factory;self.notifier=notifier

    def status(self):
        state=read(self.file)
        if not state:
            raise ValueError('This is not a title-and-script video project.')
        view={k:state.get(k) for k in ('id','title','status','stage','progress','error','approved','notification','images_completed','images_total','updated','active_ai','api_usage','gemini_keys','gemini_interruption','gemini_retry')}
        if state.get('manual_images_enabled') or (self.folder/'manual-images.json').is_file():
            from .manual_images import ManualImages
            view['manual_images']=ManualImages(self.root).status()
        view['active']=False
        try:
            with exclusive(self.lock):
                if view['status']=='running':view['status']='interrupted'
        except RuntimeError:
            view['active']=True
        ledger=read(self.folder/'planning/api-usage.json',{})
        view['api_recovery']=[{'request_id':row['id'],'status':row['status']} for row in ledger.get('requests',[]) if row['status'] in {'unknown','retry_exhausted'} or (row['status']=='pending' and not view['active'])]
        return view

    def save(self, state):
        state['updated']=time.time();atomic(self.file,state)
        self.event({k:state.get(k) for k in ('id','title','status','stage','progress','error','approved','notification','images_completed','images_total','updated','active_ai','api_usage','gemini_keys','gemini_interruption','gemini_retry')})

    def control(self, action):
        if action not in {'pause','cancel'}:raise ValueError('Choose pause or cancel.')
        atomic(self.folder/'control.json',{'action':action})
        if (self.root/'flow/batch.json').exists():FlowBatch(self.root).control(action)
        return {'requested':action,'message':'The active operation will finish safely; later operations will stop.'}

    def check(self):
        action=read(self.folder/'control.json',{}).get('action')
        if action in {'pause','cancel'}:raise WorkflowStopped(action)

    def approve(self):
        with exclusive(self.lock):
            state=read(self.file)
            if state['status'] not in {'awaiting_review','approved'}:raise ValueError('Finish generating and preview the video before approving it.')
            if not Path(state['final']).is_file():raise ValueError('Final video is missing.')
            state.update(status='approved',approved=True,approved_at=time.time());self.save(state)
        return self.status()

    def retry_request(self,request_id,acknowledge_duplicate_charge=False):
        if not re.fullmatch(r'[0-9a-f]{64}',str(request_id)):raise ValueError('Choose a checkpoint request to retry.')
        with exclusive(self.lock):
            state=read(self.file)
            if state['status'] in {'awaiting_review','approved'}:raise ValueError('Completed videos do not need request recovery; their outputs were preserved.')
            from .api_usage import UsageLedger
            ledger=UsageLedger(self.folder/'planning',self.store.load())
            result=ledger.authorize_retry(request_id,acknowledge_duplicate_charge)
            state=read(self.file);state.update(status='paused',error=None,gemini_retry=None,gemini_interruption=None)
            self.save(state)
        return result

    def settings(self, prefs):
        legacy=self.base
        key=prefs.get('deepgram_key') or legacy.deepgram_api_key_1
        if not key:raise ValueError('Configure a Deepgram API key in Settings before generating narration.')
        return legacy.override(workspace=self.root.parent,tts_enabled=True,tts_provider='deepgram',deepgram_api_key_1=key,
            deepgram_api_key_2='',deepgram_api_key_3='',tts_model=prefs['deepgram_model'],tts_endpoint=prefs['deepgram_endpoint'],tts_speed=float(prefs['deepgram_speed']),
            width=int(prefs['width']),height=int(prefs['height']),fps=int(prefs['fps']),image_mode=prefs['image_mode'],image_pattern='L{number:03d}',
            captions_enabled=True,slack_notifications_enabled=False,slack_progress_enabled=False,delete_local_after_upload=False)

    def run(self):
        with exclusive(self.lock):
            state=read(self.file)
            if not state:raise ValueError('Missing video workflow checkpoint.')
            if state['status'] in {'awaiting_review','approved'}:
                if not Path(state['final']).is_file() or not Path(state['editable']).is_file():
                    raise ValueError('Completed video/project is missing; restore it instead of automatically regenerating it.')
                return self.status()
            if (self.folder/'manual-images.json').is_file():state['manual_images_enabled']=True
            saved=self.store.load();prefs=dict(saved);prefs.update(state['preferences'])
            # Creative project inputs stay frozen; unfinished AI requests use current saved configuration.
            for key in ('provider','openai_model','qwen_model','qwen_base_url','openai_key','qwen_key','gemini_model','gemini_pause_slack_enabled',*[f'gemini_key_{n}' for n in range(1,7)]):
                prefs[key]=saved[key]
            for key,value in saved.items():
                if key.startswith('ai_') or key.endswith('_usd_per_million') or key=='rtk_proxy_enabled':prefs[key]=value
            if hasattr(self.store,'path'):prefs['_gemini_state_path']=str(self.store.path.with_name('gemini-state.json'))
            from .planning import ai_configuration
            state['active_ai']=ai_configuration(prefs)
            state.pop('gemini_interruption',None)
            if prefs['provider']!='gemini':state.pop('gemini_keys',None)
            if state.get('notification')=='sending':state['notification']='unknown'
            state.update(status='running',error=None);atomic(self.folder/'control.json',{'action':'run'});self.save(state)
            def stage(name, progress):
                self.check();state.update(stage=name,progress=max(state.get('progress',0),progress));self.save(state)
            try:
                source=self.root/'input/script.txt'
                with source.open(encoding='utf8',newline='') as handle:script=handle.read()
                if hashlib.sha256(script.encode()).hexdigest()!=state['script_sha256']:raise ValueError('The original script changed; create a new project to preserve existing checkpoints.')
                if prefs.get('character_reference') and digest(Path(prefs['character_reference']))!=state['reference_sha256']:raise ValueError('Character reference changed; restore its saved copy.')
                settings=self.settings(prefs)
                manual=bool(state.get('manual_images_enabled'))
                if not manual:
                    from .flow.configuration import selected_config
                    flow_options=selected_config(self.engine,prefs,self.root)
                    if not flow_options:raise ValueError('Local Google Flow runtime is not configured.')
                    if not re.fullmatch(r'https://flow\.google\.com/project/[A-Za-z0-9-]+',prefs['flow_project_url']):
                        raise ValueError('Configure the Google Flow project URL before starting billable planning.')
                    if self.provider_factory is make_provider and flow_options.get('provider')!='gflow-cli':
                        raise ValueError('LEGACY_PROVIDER_RETIRED: Historical batch/checkpoints preserved. Review uncertain jobs; no planning or image resubmission was started.')
                    if flow_options.get('provider')=='gflow-cli' and self.provider_factory is make_provider:
                        from .flow.gflow_cli import GflowCLIProvider
                        preflight=self.folder/'gflow-config.json';atomic(preflight,flow_options)
                        check=GflowCLIProvider(preflight,self.root);check.verify();check.generation_gate()
                        if not check.health()['authenticated']:raise ValueError('Sign in to the isolated gflow profile before starting billable planning.')
                planned=None
                if manual and (self.folder/'planning/segments.json').exists() and (self.folder/'planning/prompts.json').exists():
                    from .manual_images import cached_plan
                    planned=cached_plan(self.root)
                    stage('Reusing saved scenes and prompts',8)
                if planned is None:
                    stage('Planning scenes',2)
                    api=self.planner_factory(prefs)
                    def usage_event(summary):state['api_usage']=summary;self.save(state)
                    if isinstance(api,PlannerAPI):api.usage_event=usage_event
                    if hasattr(api,'keys'):
                        def key_event(status):
                            state['gemini_keys']=status;state['active_ai']['active_key']=status['active_key'];self.save(state)
                        api.key_event=key_event
                        def retry_event(info):
                            if info and info['status']=='waiting':self.check()
                            state['gemini_retry']=info;self.save(state)
                        api.retry_event=retry_event
                        key_event(api.keys.public())
                    planner=ScriptPlanner(api,self.folder/'planning',event=lambda name:stage(name,5),check=self.check)
                    lines,prompts=planner.plan(script,state['title'])
                else:lines,prompts=planned
                # Narration reads the untouched script; captions only normalize display whitespace.
                line_text='\n'.join(f'LINE {i:03d}: "{row["text"]}"' for i,row in enumerate(lines,1))
                line_file=self.root/'input/lines.txt'
                if line_file.exists():
                    if line_file.read_text(encoding='utf8')!=line_text:raise ValueError('Saved caption lines differ; existing work was preserved.')
                else:line_file.write_text(line_text,encoding='utf8')
                if manual:
                    from .manual_images import ManualImages
                    assets=ManualImages(self.root).recover()
                    state.update(images_completed=assets['completed'],images_total=assets['total'])
                    if not assets['ready']:
                        state.update(status='awaiting_images',stage='Import numbered images to continue',error=None)
                        self.save(state);return self.status()
                    stage('Using imported local images',45)
                else:
                    stage('Generating scene images',10)
                    config=self.folder/'flow-provider.json';atomic(config,flow_options)
                    def image_event(info):
                        state.update(images_completed=info['completed'],images_total=info['total'],progress=max(state.get('progress',0),10+35*info['completed']/max(1,info['total'])))
                        self.save(state)
                    batch=FlowBatch(self.root,ffmpeg=settings.ffmpeg,ffprobe=settings.ffprobe,event=image_event)
                    batch.configure(prompts,[prefs['character_reference']] if prefs.get('character_reference') else [],prefs['flow_project_url'],self.root/'input/images')
                    image_result=batch.run(self.provider_factory(config,self.root))
                    if image_result['status']!='completed':raise WorkflowStopped('cancel' if image_result['status']=='canceled' else 'pause')
                self.check();stage('Narration and synchronization',48)
                from .pipeline import Pipeline
                factory=self.pipeline_factory or Pipeline
                pipeline=factory(settings,self.root.name)
                phases={'generate_narration':('Narration',50),'transcribe':('Transcription',57),'align':('Synchronizing captions',64),
                        'timeline':('Building editable timeline',70),'render':('Rendering video',75),'verify':('Validating output',92)}
                for method,(label,percent) in phases.items():
                    original=getattr(pipeline,method)
                    def wrapped(*args,_fn=original,_label=label,_percent=percent,**kwargs):
                        stage(_label,_percent);result=_fn(*args,**kwargs)
                        if _label=='Synchronizing captions':
                            alignment=read(self.root/'alignment/alignment.json')
                            if alignment['global_coverage']<settings.alignment_global_coverage or any(line.coverage<settings.alignment_line_coverage for line in result):
                                raise ValueError('Alignment coverage is below the safety threshold; rendering stopped for review.')
                        self.check();return result
                    setattr(pipeline,method,wrapped)
                cached_audio=getattr(getattr(pipeline,'paths',None),'tts_audio',None)
                reuse_audio=bool(getattr(getattr(pipeline,'settings',None),'tts_enabled',False) and cached_audio and cached_audio.is_file())
                final=pipeline.run(force=False,captions=True,skip_upload=True,**({'skip_narration':True} if reuse_audio else {}))
                stage('Exporting Modern CapRocket project',95)
                from .caprocket_export import export_caprocket,export_caprocket_modern
                export_caprocket(self.root,width=settings.width,height=settings.height,modes=('images',),settings=settings)
                editable,_=export_caprocket_modern(self.root,self.root.name,settings=settings)
                state.update(final=str(final.resolve()),editable=str(editable.resolve()),final_sha256=digest(final))
                self.save(state)
                stage('Completion notification',98)
                if prefs.get('slack_enabled') and prefs.get('slack_webhook') and state.get('notification') not in {'sent','sending','unknown'}:
                    state['notification']='sending';self.save(state)
                    try:
                        from .notifications import CompletionNotice,slack_payload,_post_json
                        notice=CompletionNotice(self.root.name,final,pipeline.media.probe(final).duration,settings.width,settings.height,settings.fps,False)
                        transport=self.notifier or _post_json
                        code,_=transport(prefs['slack_webhook'],json.dumps(slack_payload(notice)).encode(),10)
                        if not 200<=code<300:raise RuntimeError('Slack did not acknowledge completion.')
                        state['notification']='sent'
                    except Exception:
                        state['notification']='unknown'  # never send a duplicate after an uncertain webhook response
                elif not prefs.get('slack_enabled'):state['notification']='disabled'
                state.update(status='awaiting_review',stage='Ready for preview and approval',progress=100,error=None)
                self.save(state)
                return self.status()
            except GeminiUnavailable as exc:
                state.update(status='paused',error=str(exc),gemini_interruption={'id':exc.interruption_id,'reason':str(exc),'next_retry':exc.next_retry})
                notices=state.setdefault('gemini_pause_notifications',{})
                self.save(state)
                if exc.interruption_id not in notices and prefs.get('gemini_pause_slack_enabled',True) and prefs.get('slack_webhook'):
                    notices[exc.interruption_id]='sending';self.save(state)
                    message=(f"⚠️ Money Atlas Studio: All configured Gemini API credentials are currently unavailable.\n\n"
                        f"Video: {state['title']}\nCurrent stage: {state['stage']}\nProgress: {state['progress']:.2f}%\nReason: {str(exc)}\n\n"
                        "Production has been paused. Completed work is saved. Please check your Gemini API settings and resume production.")
                    try:
                        from .notifications import _post_json
                        code,_=(self.notifier or _post_json)(prefs['slack_webhook'],json.dumps({'text':message},ensure_ascii=False).encode('utf8'),10)
                        notices[exc.interruption_id]='sent' if 200<=code<300 else 'unknown'
                    except Exception:notices[exc.interruption_id]='unknown'
                    self.save(state)
                state['gemini_interruption']['notification']=notices.get(exc.interruption_id,'not_configured')
                self.save(state)
                return self.status()
            except WorkflowStopped as exc:
                state.update(status='canceled' if str(exc)=='cancel' else 'paused',error=None);self.save(state);return self.status()
            except Exception as exc:
                message=str(exc)
                for key in SECRETS:
                    if prefs.get(key):message=message.replace(prefs[key],'[REDACTED]')
                message=re.sub(r'https?://\S+','[URL omitted]',message)
                state.update(status='blocked',error=message[:1800]);self.save(state)
                raise RuntimeError(state['error']) from None

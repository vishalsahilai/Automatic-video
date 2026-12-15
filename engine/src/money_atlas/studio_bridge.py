"""Local JSON-lines bridge used by the Electron Studio (no listening server)."""
from __future__ import annotations

import argparse
import contextlib
import json
import re
import sys
from pathlib import Path

SECRETS = ()
LOG_PATH = None

def emit(kind, **values):
    line = json.dumps({"type": kind, **values}, ensure_ascii=True)
    for secret in SECRETS:
        if secret:
            line = line.replace(secret, "[REDACTED]")
    print(line, file=sys.__stdout__, flush=True)
    if LOG_PATH is not None:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with LOG_PATH.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")


class LogWriter:
    def write(self, value):
        for line in value.splitlines():
            if line.strip():
                emit("log", message=line)
    def flush(self):
        pass


def project_path(settings, project_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", project_id):
        raise ValueError("Project ID must contain only letters, numbers, underscores or hyphens")
    return settings.workspace.resolve() / project_id


def describe(root):
    from .flow.batch import read
    automation = read(root / 'automation/job.json', {})
    timeline = root / "timing/timeline.json"
    data = json.loads(timeline.read_text(encoding="utf-8-sig")) if timeline.exists() else {}
    final = root / "render" / f"{root.name}_final.mp4"
    editable = root / "render" / f"{root.name}_CapRocket_Editable.fve.json"
    images = [p for p in (root / "input").rglob("*") if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}]
    return dict(id=root.name, character_reference=automation.get('preferences',{}).get('character_reference'), title=automation.get('title',root.name), automated=bool(automation), automation_status=automation.get('status'), duration=data.get("audio_duration", 0), images=len(images),
                narration=any((root / p).is_file() for p in ["tts/narration.wav", "transcription/canonical.wav"]),
                captions=(root / "render/captions.ass").exists(), rendered=final.exists(), editable=editable.exists(),
                final=str(final) if final.exists() else None, project=str(editable) if editable.exists() else None,
                root=str(root), updated=max([root.stat().st_mtime, *[p.stat().st_mtime for p in [timeline, final, editable] if p.exists()]]))


def main():
    global SECRETS, LOG_PATH
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["list", "generate", "editable", "modern", "create", "logs",
                                           "flow-defaults", "flow-configure", "flow-status", "flow-prepare", "flow-run", "flow-control",
                                           "settings-get", "settings-save", "settings-test", "gflow-health", "gflow-login", "gflow-updates", "auto-manual-enable", "auto-manual-import", "auto-prompts", "auto-create", "auto-run", "auto-retry", "auto-status", "auto-control", "auto-approve"])
    parser.add_argument("project_id", nargs="?")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    try:
        from .secure_settings import SettingsStore, SECRETS as SETTINGS_SECRETS
        store=SettingsStore(engine=Path.cwd())
        if args.action=='gflow-updates':
            from .flow.versions import check_upstream
            emit('result',updates=check_upstream(store.load().get('gflow_version','0.118.0')))
            return
        if args.action in {'gflow-health','gflow-login'}:
            from .flow.configuration import selected_config
            from .flow.gflow_cli import GflowCLIProvider
            options=selected_config(Path.cwd(),dict(store.load(),image_provider='gflow-cli'))
            config=store.path.parent/'gflow-provider.json'
            from .checkpoints import atomic
            atomic(config,options)
            provider=GflowCLIProvider(config,store.path.parent)
            if args.action=='gflow-health':emit('result',gflow=provider.health())
            else:
                provider.verify()
                import subprocess,os
                child=subprocess.Popen([str(provider.python),'-I','-m','gflow_cli','auth','login','--profile',provider.profile],cwd=provider.home,env=provider.environment(),stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
                emit('result',gflow={'login_opened':True,'message':'Complete normal Google sign-in in the isolated browser. No image generation was started.'})
            return
        if args.action=='settings-test':
            from .planning import make_planner
            saved=store.load();SECRETS=tuple(saved.get(key,'') for key in SETTINGS_SECRETS)
            saved['_gemini_state_path']=str(store.path.with_name('gemini-state.json'))
            payload=json.loads(sys.stdin.read() or '{}');api=make_planner(saved)
            result=api.test_connection(key_number=payload.get('key_number')) if saved['provider']=='gemini' else api.test_connection()
            emit('result',connection=result)
            return
        if args.action in {'settings-get','settings-save'}:
            # Settings must remain available even when legacy .env is incomplete.
            if args.action=='settings-save':store.save(json.load(sys.stdin))
            emit('result',settings=store.public())
            return
        from .config import Settings
        auto=args.action.startswith('auto-')
        settings = Settings.load(Path(".env"),overrides={'tts_enabled':False} if auto else None).override(delete_local_after_upload=False, slack_notifications_enabled=False, slack_progress_enabled=False)
        saved=store.load() if auto else {}
        SECRETS = (*settings.deepgram_api_keys(), settings.slack_webhook_url,*[saved.get(k,'') for k in SETTINGS_SECRETS])
        if args.action=='auto-create':
            from .automation import create_video
            from .planning import make_planner
            make_planner(saved)  # configuration check only, no API request
            payload=json.load(sys.stdin)
            if 'character_reference' in payload:
                saved=dict(saved,character_reference=payload['character_reference'])
            root=create_video(settings.workspace,payload['title'],payload['script'],saved)
            emit('result',project=describe(root))
            return
        if args.action == "flow-defaults":
            prefs=store.load()
            emit('result', flowDefaults={'provider':'gflow-cli', 'project_url':prefs['flow_project_url'],
                 'references':[prefs['character_reference']] if prefs.get('character_reference') else [], 'configured':True})
            return
        if args.action == "list":
            workspace = settings.workspace.resolve()
            emit("result", projects=[describe(p) for p in sorted(workspace.iterdir()) if p.is_dir()] if workspace.exists() else [])
            return
        root = project_path(settings, args.project_id or "")
        if auto:
            from .automation import VideoWorkflow
            workflow=VideoWorkflow(root,Path.cwd(),settings,store,event=lambda state:emit('automation',**state))
            if args.action in {'auto-manual-enable','auto-manual-import'}:
                from .manual_images import ManualImages
                assets=ManualImages(root)
                if args.action=='auto-manual-enable':assets.enable()
                else:assets.import_files(json.load(sys.stdin)['files'])
                result=workflow.status()
            elif args.action=='auto-prompts':
                from .manual_images import cached_plan
                _,prompts=cached_plan(root)
                emit('result',prompts='\n\n'.join(row['scene_id']+': '+row['prompt'] for row in prompts));return
            elif args.action=='auto-status':result=workflow.status()
            elif args.action=='auto-retry':
                payload=json.load(sys.stdin);workflow.retry_request(payload['request_id'],payload.get('acknowledge_duplicate_charge'));result=workflow.status()
            elif args.action=='auto-control':result=workflow.control(json.load(sys.stdin)['action'])
            elif args.action=='auto-approve':result=workflow.approve()
            else:
                LOG_PATH=root/'logs/studio.jsonl'
                with contextlib.redirect_stdout(LogWriter()),contextlib.redirect_stderr(LogWriter()):result=workflow.run()
            emit('result',automation=result,project=describe(root))
            return
        if args.action.startswith('flow-'):
            from .flow.batch import FlowBatch
            from .flow.factory import make_provider
            from .models import ProjectPaths
            if not root.is_dir():
                raise ValueError('Select an existing video project first.')
            batch = FlowBatch(root, ffmpeg=settings.ffmpeg, ffprobe=settings.ffprobe,
                              event=lambda state: emit('flow', **state))
            if args.action == 'flow-status':
                result = batch.status()
            elif args.action == 'flow-configure':
                payload = json.load(sys.stdin)
                from .flow.configuration import selected_config
                from .checkpoints import atomic
                if not batch.manifest.exists():atomic(root/'automation/flow-provider.json',selected_config(Path.cwd(),store.load(),root))
                result = batch.configure(payload['prompts'], payload['references'], payload['project_url'],
                                         ProjectPaths(args.project_id, root).images, settings.image_pattern)
            elif args.action == 'flow-control':
                result = batch.control(json.load(sys.stdin)['action'])
            else:
                LOG_PATH = root / 'logs/studio.jsonl'
                config=root/'automation/flow-provider.json'
                result = batch.run(make_provider(config if config.exists() else Path('flow-provider.json'), root), prepare_only=args.action == 'flow-prepare')
            # Keep dashboard updates bounded for projects with hundreds of full prompts.
            if 'items' in result:
                result = {**result, 'items': [{k: row.get(k) for k in ('scene_id', 'status', 'error')} for row in result['items']]}
                result.pop('preparation', None)
            emit('result', flow=result)
            return
        if args.action == "modern":
            from .caprocket_export import export_caprocket_modern
            output,report=export_caprocket_modern(root,args.project_id,settings=settings)
            emit("result",projectFile=str(output),report=report)
            return
        if args.action == "logs":
            log = root / "logs/studio.jsonl"
            rows = log.read_text(encoding="utf-8").splitlines()[-1000:] if log.exists() else []
            lines = []
            for row in rows:
                try:
                    item = json.loads(row)
                    if item.get("message"):
                        lines.append(f"{item['type']}: {item['message']} {item.get('status', '')}")
                except ValueError:
                    continue
            emit("result", lines=lines)
            return
        if args.action == "generate":
            LOG_PATH = root / "logs/studio.jsonl"
        if args.action == "create":
            (root / "input/images").mkdir(parents=True, exist_ok=False)
            emit("result", project=describe(root))
            return
        if args.action == "generate":
            from .pipeline import Pipeline
            with contextlib.redirect_stdout(LogWriter()), contextlib.redirect_stderr(LogWriter()):
                pipeline = Pipeline(settings, args.project_id)
                stages = {"validate": "Validating assets", "generate_narration": "Generating / reusing narration",
                          "canonical_audio": "Preparing canonical audio", "transcribe": "Transcribing narration",
                          "align": "Aligning script lines", "timeline": "Generating timeline",
                          "render": "Rendering images, captions and narration", "verify": "Validating final output"}
                for method, label in stages.items():
                    original = getattr(pipeline, method)
                    def wrapped(*a, _method=original, _label=label, **kw):
                        emit("stage", message=_label, status="running")
                        result = _method(*a, **kw)
                        if _label == "Aligning script lines":
                            alignment = json.loads((root / "alignment/alignment.json").read_text())
                            if alignment["global_coverage"] < settings.alignment_global_coverage or any(line.coverage < settings.alignment_line_coverage for line in result):
                                raise ValueError(f"Alignment is below the configured safety threshold. Inspect {root / 'alignment/alignment_report.txt'} before rendering.")
                        emit("stage", message=_label, status="completed")
                        return result
                    setattr(pipeline, method, wrapped)
                final = pipeline.run(force=args.force, captions=True, skip_upload=True)
                emit("stage", message="Comparing exported audio with narration", status="running")
                from .audio_validation import compare_narration
                timeline = json.loads((root / "timing/timeline.json").read_text())
                comparison = compare_narration(root / "transcription/canonical.wav", final,
                                               timeline["audio_duration"], settings.ffmpeg)
                (root / "render/audio_validation.json").write_text(json.dumps(comparison, indent=2))
                emit("stage", message="Comparing exported audio with narration", status="completed")
        emit("stage", message="Generating editable project", status="running")
        from .caprocket_export import export_caprocket
        export_caprocket(root, width=settings.width, height=settings.height, modes=("images",), settings=settings)
        emit("stage", message="Ready for editing", status="completed")
        emit("result", project=describe(root))
    except Exception as exc:
        import traceback
        emit("log", message=traceback.format_exc())
        emit("error", message=f"{type(exc).__name__}: {exc}", resumable=True)
        sys.exit(1)


if __name__ == "__main__":
    main()

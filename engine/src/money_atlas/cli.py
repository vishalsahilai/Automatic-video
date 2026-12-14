from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

from .config import Settings
from .doctor import run_doctor
from .drive import DriveClient
from .errors import MoneyAtlasError, PermanentError
from .pipeline import Pipeline


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="money-atlas", description="Synchronization-first local video rendering")
    parser.add_argument("--env-file", type=Path, default=Path(".env"), help="configuration file (default: .env)")
    parser.add_argument("--verbose", action="store_true")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor", help="check local installation")
    sub.add_parser("auth", help="authenticate Google Drive OAuth")
    sub.add_parser("list-projects", help="list projects beneath Drive Projects/")
    studio = sub.add_parser("studio", help="open Money Atlas Video Studio")
    studio.add_argument("project_id", nargs="?")
    studio.add_argument("--tts", action="store_true")
    studio.add_argument("--captions", action="store_true")
    studio.add_argument("--generate", action="store_true", help="start processing after opening")
    project_commands = (
        "download",
        "validate",
        "synthesize",
        "transcribe",
        "align",
        "timeline",
        "render",
        "run",
        "verify-sync",
        "upload",
        "clean",
        "state",
    )
    for command in project_commands:
        item = sub.add_parser(command)
        item.add_argument("project_id")
        item.add_argument("--dry-run", action="store_true")
        if command in {"synthesize", "transcribe", "render", "run"}:
            item.add_argument("--force", action="store_true")
        if command in {"transcribe", "run"}: item.add_argument("--model", choices=["tiny", "tiny.en", "base", "base.en", "small", "small.en", "medium", "medium.en", "large-v3"])
        if command in {"render", "run"}:
            captions = item.add_mutually_exclusive_group()
            captions.add_argument("--captions", action="store_true", dest="captions")
            captions.add_argument("--no-captions", action="store_false", dest="captions")
            item.set_defaults(captions=None)
            item.add_argument("--fps", type=int)
            item.add_argument("--crf", type=int)
        if command == "run":
            tts_mode = item.add_mutually_exclusive_group()
            tts_mode.add_argument(
                "--tts",
                action="store_true",
                dest="tts_enabled",
                help="enable Deepgram narration for this run",
            )
            tts_mode.add_argument(
                "--no-tts",
                action="store_false",
                dest="tts_enabled",
                help="use one narration audio file from input/",
            )
            item.set_defaults(tts_enabled=None)

            narration = item.add_mutually_exclusive_group()
            narration.add_argument(
                "--force-narration",
                action="store_true",
                help="regenerate TTS chunks without forcing transcription or rendering",
            )
            narration.add_argument(
                "--skip-narration",
                action="store_true",
                help="reuse existing narration and make no TTS API requests",
            )
            item.add_argument("--skip-upload", action="store_true")
            item.add_argument("--skip-transcription", action="store_true")
            item.add_argument("--force-transcription", action="store_true")
            item.add_argument("--force-render", action="store_true")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    if args.command == "studio":
        import os
        import subprocess
        repo = Path(__file__).resolve().parents[2]
        editor = Path(os.environ.get("MONEY_ATLAS_CAPROCKET", str(Path.home() / "CapRocket-Custom")))
        electron = editor / "node_modules/electron/dist/electron.exe"
        portable = editor / "release/MoneyAtlasStudio/MoneyAtlasStudio.exe"
        if not electron.is_file() and not portable.is_file():
            print(f"CapRocket runtime missing: {electron}", file=sys.stderr)
            return 2
        command = [str(electron), str(editor), "--studio-root", str(repo)]
        if portable.is_file():
            command = [str(portable), "--studio-root", str(repo)]
        if args.project_id:
            command += ["--project-id", args.project_id]
        if args.generate or args.tts or args.captions:
            command += ["--generate"]
        if args.tts:
            command += ["--tts"]
        subprocess.Popen(command, cwd=repo, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return 0
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(levelname)s %(message)s")
    try:
        settings = Settings.load(args.env_file)
        if args.command == "synthesize":
            settings = settings.override(tts_enabled=True)
        elif (
            args.command == "run"
            and args.tts_enabled is not None
        ):
            settings = settings.override(
                tts_enabled=args.tts_enabled
            )
        if (
            args.command == "run"
            and args.force_narration
            and not settings.tts_enabled
        ):
            raise PermanentError(
                "--force-narration requires Deepgram TTS",
                "TTS is disabled for this run.",
                "Enable TTS in .env or add --tts.",
            )
        if hasattr(args, "fps") or hasattr(args, "crf"):
            settings = settings.override(fps=getattr(args, "fps", None), crf=getattr(args, "crf", None))
        if args.command == "doctor": return run_doctor(settings)
        drive = DriveClient(settings.credentials_file, settings.token_file, settings.drive_root_folder_id)
        if args.command == "auth": drive.authenticate(interactive=True); print("PASS  Google Drive authentication completed."); return 0
        if args.command == "list-projects":
            for project in drive.list_projects(): print(project)
            return 0
        pipeline = Pipeline(settings, args.project_id, verbose=args.verbose, dry_run=getattr(args, "dry_run", False))
        if args.command == "download": pipeline.download()
        elif args.command == "validate": pipeline.validate()
        elif args.command == "synthesize":
            if not pipeline.paths.script_file.is_file():
                pipeline.download()
            pipeline.generate_narration(args.force)
        elif args.command == "transcribe": pipeline.transcribe(args.force, args.model)
        elif args.command == "align": pipeline.align()
        elif args.command == "timeline": pipeline.timeline()
        elif args.command == "render": pipeline.render(args.force, args.captions)
        elif args.command == "run":
            if args.force and args.skip_narration:
                raise PermanentError(
                    "Run options conflict",
                    "--force and --skip-narration cannot be used together.",
                    "Remove one of those options and retry.",
                )
            pipeline.run(
                force=args.force,
                force_transcription=args.force_transcription,
                force_render=args.force_render,
                force_narration=args.force_narration,
                skip_narration=args.skip_narration,
                captions=args.captions,
                skip_upload=args.skip_upload,
                skip_transcription=args.skip_transcription,
                model=args.model,
            )
        elif args.command == "verify-sync": pipeline.verify()
        elif args.command == "upload": pipeline.upload()
        elif args.command == "clean": pipeline.clean()
        elif args.command == "state": print(json.dumps(pipeline.state.load(), indent=2))
        return 0
    except MoneyAtlasError as exc:
        print(f"FAIL  {exc}", file=sys.stderr); return 2
    except KeyboardInterrupt:
        print("Cancelled by user.", file=sys.stderr); return 130


if __name__ == "__main__":
    raise SystemExit(main())

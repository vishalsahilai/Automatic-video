from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

from .alignment import align_script, write_alignment_report
from .config import Settings
from .drive import DriveClient
from .errors import MoneyAtlasError, PermanentError, RetryableError
from .media import FFmpeg
from .models import AlignedLine, ProjectPaths
from .notifications import CompletionNotice, RenderProgressNotice, RenderStartedNotice, SlackNotifier
from .progress import RenderProgress, format_terminal_progress
from .rendering import Renderer
from .script_io import (
    load_narration_chunks,
    narration_sha256,
    parse_lines_file,
    read_narration_script,
    require_images,
)
from .state import StateStore
from .timing import build_timeline, load_timeline, save_timeline
from .transcription import load_words, transcribe_local
from .util import read_json, write_json
from .validation import validate_output, verify_sync


class Pipeline:
    def __init__(self, settings: Settings, project_id: str, *, verbose: bool = False, dry_run: bool = False):
        self.settings, self.project_id, self.verbose, self.dry_run = settings, project_id, verbose, dry_run
        self.paths = ProjectPaths(project_id, settings.workspace / project_id); self.paths.ensure()
        self.state = StateStore(self.paths.state_file)
        self.media = FFmpeg(settings.ffmpeg, settings.ffprobe)

    def _say(self, message: str) -> None: print(message)

    def drive(self) -> DriveClient:
        return DriveClient(
            self.settings.credentials_file,
            self.settings.token_file,
            self.settings.drive_root_folder_id,
            self.settings.youtube_complete_videos_folder_id,
        )

    def download(self) -> list[Path]:
        if self.dry_run: self._say("DRY RUN: would download Drive input assets"); return []
        files = self.drive().download_project(self.project_id, self.paths.input)
        self.state.update("download", files=len(files)); self._say(f"✓ Assets downloaded: {len(files)} files"); return files

    def _input_assets_available(self) -> bool:
        return (
            self.paths.lines_file.is_file()
            and self.paths.script_file.is_file()
            and self.paths.images.is_dir()
        )

    def _manual_narration_audio(self) -> Path:
        supported_audio = {
            ".wav",
            ".mp3",
            ".m4a",
            ".aac",
            ".flac",
            ".ogg",
        }
        audios = [
            path
            for path in self.paths.input.iterdir()
            if (
                path.is_file()
                and path.suffix.lower() in supported_audio
            )
        ]
        if len(audios) != 1:
            raise PermanentError(
                "Expected exactly one narration audio file",
                (
                    f"Found {len(audios)}: "
                    f"{', '.join(path.name for path in audios)}"
                ),
                (
                    "When TTS_ENABLED=false, keep exactly one supported "
                    "narration audio file inside input/."
                ),
            )
        return audios[0]

    def narration_source(self) -> Path:
        if not self.settings.tts_enabled:
            return self._manual_narration_audio()
        if not self.paths.tts_audio.is_file():
            raise PermanentError(
                "Generated narration is missing",
                str(self.paths.tts_audio),
                (
                    f"Run money-atlas run {self.project_id} to generate "
                    "the Deepgram narration first."
                ),
            )
        return self.paths.tts_audio

    def _tts_client(self) -> Any:
        try:
            from .tts import DeepgramTTS
        except ImportError as exc:
            raise PermanentError(
                "Deepgram TTS support is not installed",
                str(exc),
                "Add src/money_atlas/tts.py and run: pip install -e .",
            ) from exc

        return DeepgramTTS(
            endpoint=self.settings.tts_endpoint,
            api_keys=self.settings.deepgram_api_keys(),
            model=self.settings.tts_model,
            speed=self.settings.tts_speed,
            expressivity=self.settings.tts_expressivity,
            encoding=self.settings.tts_encoding,
            container=self.settings.tts_container,
            sample_rate=self.settings.tts_sample_rate,
            retries=self.settings.tts_retries,
            timeout_seconds=self.settings.tts_timeout_seconds,
            key_rotation_enabled=(
                self.settings.tts_key_rotation_enabled
            ),
        )

    def generate_narration(self, force: bool = False) -> Path:
        if not self.settings.tts_enabled:
            return self._manual_narration_audio()

        script_path = self.paths.script_file
        script_text, chunks = load_narration_chunks(
            script_path,
            self.settings.tts_chunk_max_chars,
        )

        if self.dry_run:
            if self.paths.tts_audio.is_file() and not force:
                self._say(
                    "DRY RUN: would reuse generated narration "
                    f"({len(chunks)} TTS chunks)"
                )
                return self.paths.tts_audio
            raise PermanentError(
                "Dry run cannot generate missing narration",
                str(self.paths.tts_audio),
                "Run without --dry-run once to generate the TTS audio.",
            )

        generated = self._tts_client().synthesize_chunks(
            chunks,
            output_dir=self.paths.tts_chunks,
            cache_dir=self.paths.tts_cache,
            force=force,
        )
        narration = self.media.join_tts_chunks(
            generated,
            self.paths.tts_audio,
            force=force,
        )
        duration = self.media.probe(narration).duration
        self.state.update(
            "tts",
            provider=self.settings.tts_provider,
            model=self.settings.tts_model,
            script=script_path.name,
            script_sha256=narration_sha256(script_text),
            chunks=len(generated),
            audio=str(narration),
            duration=duration,
        )
        self._say(
            f"✓ Deepgram narration prepared: {len(generated)} chunk(s), "
            f"{duration:.3f}s"
        )
        return narration

    def prepare_narration(
        self,
        *,
        force: bool = False,
        skip: bool = False,
    ) -> Path:
        if force and skip:
            raise PermanentError(
                "Narration options conflict",
                "force=True and skip=True were both requested.",
                "Choose either narration regeneration or cached narration reuse.",
            )
        if skip:
            return self.narration_source()
        return self.generate_narration(force)

    def validate(self) -> tuple[list, dict[int, Path], Path]:
        lines = parse_lines_file(self.paths.lines_file)
        script = read_narration_script(self.paths.script_file)
        images = require_images(lines, self.paths.images, self.settings.image_pattern)
        audio = (
            self.paths.tts_audio
            if self.settings.tts_enabled
            else self._manual_narration_audio()
        )
        for image in images.values():
            info = self.media.probe(image)
            if info.video:
                width, height = int(info.video[0].get("width", 0)), int(info.video[0].get("height", 0))
                if width < self.settings.width * self.settings.low_resolution_warning_ratio or height < self.settings.height * self.settings.low_resolution_warning_ratio:
                    self._say(f"WARN  Low-resolution source image: {image.name} ({width}x{height})")
        audio_status = (
            audio.name
            if audio.is_file()
            else "pending TTS generation"
        )
        self.state.update(
            "validate",
            lines=len(lines),
            images=len(images),
            script=self.paths.script_file.name,
            script_characters=len(script),
            audio=audio_status,
        )
        self._say(
            f"✓ {len(lines)} lines parsed; {len(images)} images validated; "
            f"script: {self.paths.script_file.name}"
        )
        return lines, images, audio

    def canonical_audio(self, source: Path, force: bool = False) -> Path:
        output = self.paths.transcription / "canonical.wav"
        self.media.prepare_canonical_audio(source, output, force=force)
        self._say(f"✓ Canonical audio prepared: {self.media.probe(output).duration:.3f}s"); return output

    def transcribe(
        self,
        force: bool = False,
        model: str | None = None,
        *,
        force_narration: bool = False,
        skip_narration: bool = False,
    ):
        self.validate()
        audio = self.prepare_narration(
            force=force_narration,
            skip=skip_narration,
        )
        canonical = self.canonical_audio(
            audio,
            force or force_narration,
        )
        words = transcribe_local(canonical, self.paths.transcription / "whisper.json", model=model or self.settings.whisper_model,
                                 device=self.settings.whisper_device, compute_type=self.settings.whisper_compute_type,
                                 vad=self.settings.whisper_vad, language=self.settings.whisper_language, force=force)
        self.state.update("transcribe", words=len(words), model=model or self.settings.whisper_model); self._say(f"✓ Local transcription complete: {len(words)} words")
        return words

    def align(self) -> list[AlignedLine]:
        lines, _, _ = self.validate(); words = load_words(self.paths.transcription / "whisper.json")
        aligned, coverage, extras = align_script(lines, words)
        report = self.paths.alignment / "alignment_report.txt"
        problems = write_alignment_report(report, aligned, coverage, extras, min_line=self.settings.alignment_line_coverage,
                                          min_seconds=self.settings.alignment_min_line_seconds, max_seconds=self.settings.alignment_max_line_seconds)
        write_json(self.paths.alignment / "alignment.json", {"global_coverage": coverage, "lines": [{
            "number": a.line.number, "text": a.line.text, "source_line": a.line.source_line, "start": a.start, "end": a.end,
            "coverage": a.coverage, "matched_words": a.matched_words, "missing_words": a.missing_words, "substitutions": a.substitutions} for a in aligned]})
        hard = [p for p in problems if "coverage below" in p]
        threshold_met = coverage >= self.settings.alignment_global_coverage and not hard
        self.state.update(
            "align",
            coverage=coverage,
            threshold_met=threshold_met,
            low_coverage_lines=len(hard),
            warnings=len(problems),
            report=str(report),
        )
        if not threshold_met:
            self._say(
                "WARN  Alignment safety threshold was not met; continuing to "
                "timeline and rendering as requested. "
                f"Global coverage {coverage:.1%}; {len(hard)} line(s) below "
                f"threshold. Report: {report}"
            )
        else:
            self._say(f"✓ Alignment complete: {coverage:.1%} coverage")
        return aligned

    def _load_alignment(self) -> list[AlignedLine]:
        path = self.paths.alignment / "alignment.json"
        if not path.exists(): raise PermanentError("alignment.json is missing", str(path), "Run money-atlas align PROJECT_ID first.")
        data = read_json(path); lines = parse_lines_file(self.paths.lines_file); by_number = {l.number: l for l in lines}
        return [AlignedLine(by_number[x["number"]], x["start"], x["end"], x["coverage"], x["matched_words"], x["missing_words"], [tuple(v) for v in x["substitutions"]]) for x in data["lines"]]

    def timeline(self):
        _, images, _ = self.validate(); aligned = self._load_alignment(); canonical = self.canonical_audio(self.narration_source())
        timeline = build_timeline(self.project_id, aligned, images, self.media.probe(canonical).duration, self.settings.fps, self.paths.input,
                                  self.settings.timeline_lead_in, self.settings.timeline_tail)
        save_timeline(self.paths.timing / "timeline.json", timeline); self.state.update("timeline", frames=timeline.total_frames)
        self._say(f"✓ Timeline validated: {timeline.total_frames} frames"); return timeline

    def render(self, force: bool = False, captions: bool | None = None) -> Path:
        self.validate(); canonical = self.canonical_audio(self.narration_source()); timeline = load_timeline(self.paths.timing / "timeline.json")
        progress_callback = self._render_progress_callback(timeline)
        final = Renderer(self.settings).render(
            self.paths,
            timeline,
            canonical,
            force=force,
            captions=captions,
            progress_callback=progress_callback,
        )
        result = validate_output(final, timeline, self.settings); self.state.update("render", file=str(final), **result)
        # MONEY_ATLAS_CAPROCKET_AUTO_EXPORT
        try:
            from .caprocket_export import export_caprocket
            caprocket_files = export_caprocket(
                self.paths.root,
                self.project_id,
                width=self.settings.width,
                height=self.settings.height,
            )
            for caprocket_file in caprocket_files:
                self._say(f"✓ CapRocket project created: {caprocket_file}")
        except Exception as caprocket_exc:
            self._say(f"WARN CapRocket export skipped: {caprocket_exc}")
        self._say(f"✓ Video rendered and validated: {final.name}"); return final

    def _slack_notifier(self) -> SlackNotifier:
        return SlackNotifier(
            self.settings.slack_webhook_url,
            timeout=self.settings.slack_timeout_seconds,
            retries=self.settings.slack_retries,
        )

    def _render_progress_callback(self, timeline):
        terminal_enabled = self.settings.progress_enabled
        slack_enabled = (
            self.settings.slack_notifications_enabled
            and self.settings.slack_progress_enabled
            and not self.dry_run
        )
        if not terminal_enabled and not slack_enabled:
            return None

        notifier = self._slack_notifier() if slack_enabled else None
        if notifier is not None:
            try:
                notifier.send_started(
                    RenderStartedNotice(
                        project_id=self.project_id,
                        width=self.settings.width,
                        height=self.settings.height,
                        segments=len(timeline.entries),
                        duration_seconds=timeline.total_frames / timeline.fps,
                    )
                )
                self._say("✓ Slack rendering-start notification sent")
            except MoneyAtlasError as exc:
                self._say(f"WARN  Slack rendering-start notification failed: {exc}")

        milestones = self.settings.progress_milestone_values()
        sent_milestones: set[int] = set()
        last_terminal_elapsed = -self.settings.progress_update_seconds
        last_slack_elapsed = 0.0

        def report(progress: RenderProgress) -> None:
            nonlocal last_terminal_elapsed, last_slack_elapsed
            if terminal_enabled and (
                progress.complete
                or progress.elapsed_seconds - last_terminal_elapsed >= self.settings.progress_update_seconds
            ):
                self._say(format_terminal_progress(progress))
                last_terminal_elapsed = progress.elapsed_seconds

            if notifier is None or progress.complete:
                return
            pending = [value for value in milestones if value not in sent_milestones and progress.percent >= value]
            if not pending:
                return
            if progress.elapsed_seconds - last_slack_elapsed < self.settings.slack_progress_min_interval_seconds:
                return
            try:
                notifier.send_progress(
                    RenderProgressNotice(
                        project_id=self.project_id,
                        percent=progress.percent,
                        elapsed_seconds=progress.elapsed_seconds,
                        estimated_remaining_seconds=progress.estimated_remaining_seconds,
                    )
                )
            except MoneyAtlasError as exc:
                self._say(f"WARN  Slack rendering-progress notification failed: {exc}")
                return
            sent_milestones.update(value for value in milestones if value <= progress.percent)
            last_slack_elapsed = progress.elapsed_seconds
            self._say(f"✓ Slack rendering-progress notification sent: {progress.percent:.1f}%")

        return report

    def verify(self) -> dict[str, object]:
        timeline = load_timeline(self.paths.timing / "timeline.json"); final = self.paths.render / f"{self.project_id}_final.mp4"
        result = verify_sync(self.paths, final, timeline, self.settings); write_json(self.paths.render / "sync_report.json", result)
        self.state.update("verify_sync", **result); self._say(f"✓ Synchronization verified: {result['samples']} representative frames"); return result

    def upload(self, *, cleanup_local: bool = True) -> list[str]:
        final = self.paths.render / f"{self.project_id}_final.mp4"
        if not final.exists():
            raise PermanentError("Upload output is missing", str(final), "Run render before upload.")
        script = self.paths.script_file
        if not script.is_file():
            raise PermanentError(
                "Completed-project script is missing",
                str(script),
                "Place one supported script text file in input/.",
            )
        if self.dry_run:
            self._say(
                "DRY RUN: would upload "
                f"{final.name} and {script.name} to "
                f"YouTube_Complete_videos/{self.project_id}"
            )
            return []
        uploaded = self.drive().upload_completed_project(
            self.project_id,
            final,
            script,
        )
        ids = [uploaded["video"], uploaded["script"]]
        self.state.update(
            "upload",
            file_ids=ids,
            video_file_id=uploaded["video"],
            script_file_id=uploaded["script"],
        )
        self._say(
            "✓ Final video and script uploaded to "
            f"YouTube_Complete_videos/{self.project_id}"
        )
        if cleanup_local and self.settings.delete_local_after_upload:
            self._say("Local project retained. Cleanup must be requested explicitly.")
        return ids

    def delete_local_project(self) -> None:
        workspace = self.settings.workspace.resolve()
        project_root = self.paths.root.resolve()
        if project_root.parent != workspace or project_root.name != self.project_id or project_root == workspace:
            raise PermanentError("Local cleanup safety check failed", str(project_root),
                                 "Ensure MONEY_ATLAS_WORKSPACE and PROJECT_ID identify one direct project folder.")
        try:
            if project_root.exists():
                shutil.rmtree(project_root)
        except OSError as exc:
            raise RetryableError("Google Drive upload succeeded but local cleanup failed", str(exc),
                                 f"Close programs using files under {project_root}, then delete that project folder manually.") from exc
        self._say(f"✓ Local project data deleted after successful upload: {project_root}")

    def notify_success(self, notice: CompletionNotice) -> None:
        if not self.settings.slack_notifications_enabled:
            return
        if self.dry_run:
            self._say("DRY RUN: would send Slack completion notification")
            return
        notifier = self._slack_notifier()
        try:
            notifier.send_completion(notice)
        except MoneyAtlasError as exc:
            if self.paths.root.exists():
                self.state.update("slack_notification", sent=False, error=str(exc))
            self._say(f"WARN  {exc}")
            return
        if self.paths.root.exists():
            self.state.update("slack_notification", sent=True)
        self._say("✓ Slack completion notification sent")

    def run(self, *, force: bool = False, force_transcription: bool = False, force_render: bool = False,
            force_narration: bool = False, skip_narration: bool = False,
            captions: bool | None = None, skip_upload: bool = False, skip_transcription: bool = False, model: str | None = None) -> Path:
        self._say(f"PROJECT: {self.project_id}\n")
        if (force or force_narration) and skip_narration:
            raise PermanentError(
                "Narration options conflict",
                "Forced narration and --skip-narration were both requested.",
                "Remove either --force/--force-narration or --skip-narration.",
            )
        if not self._input_assets_available(): self.download()
        self.validate()
        if not skip_transcription:
            self.transcribe(
                force or force_transcription,
                model,
                force_narration=(force or force_narration),
                skip_narration=skip_narration,
            )
        elif not (self.paths.transcription / "whisper.json").exists():
            raise PermanentError("--skip-transcription cannot be used", "No cached whisper.json exists.", "Run transcription once before skipping it.")
        else:
            source = self.prepare_narration(
                force=(force or force_narration),
                skip=skip_narration,
            )
            self.canonical_audio(
                source,
                force or force_narration,
            )
        self.align(); self.timeline(); final = self.render(force or force_render, captions); self.verify()
        final_info = self.media.probe(final)
        uploaded = False
        if not skip_upload:
            self.upload(cleanup_local=False)
            uploaded = not self.dry_run
        local_deleted = False
        if uploaded and self.settings.delete_local_after_upload:
            self._say("Local project retained. Cleanup must be requested explicitly.")
        self.notify_success(
            CompletionNotice(
                project_id=self.project_id,
                final_file=final,
                duration_seconds=final_info.duration,
                width=self.settings.width,
                height=self.settings.height,
                fps=self.settings.fps,
                uploaded=uploaded,
                local_deleted=local_deleted,
            )
        )
        if local_deleted:
            self._say(f"\nFINAL:\nUploaded to Google Drive; local project data deleted ({self.project_id})")
        else:
            self._say(f"\nFINAL:\n{final}")
        return final

    def clean(self) -> None:
        for folder in (self.paths.transcription, self.paths.alignment, self.paths.timing, self.paths.render, self.paths.logs):
            if folder.exists(): shutil.rmtree(folder)
        self.state.clear(); self.paths.ensure(); self._say(f"Cleaned derived files for {self.project_id}; input assets were preserved.")

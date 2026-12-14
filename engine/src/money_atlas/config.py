from __future__ import annotations

import os
from dataclasses import dataclass, field, fields, replace
from pathlib import Path

from .errors import PermanentError


def _read_env_file(path: Path) -> dict[str, str]:
    result: dict[str, str] = {}
    if not path.exists():
        return result
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        result[key.strip()] = value.strip().strip('"').strip("'")
    return result


def _bool(value: str) -> bool:
    return value.lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    workspace: Path = Path("workspace")
    drive_root_folder_id: str = ""
    youtube_complete_videos_folder_id: str = ""
    credentials_file: Path = Path("credentials.json")
    token_file: Path = Path("token.json")
    drive_upload_timeline: bool = True
    drive_upload_report: bool = True
    whisper_model: str = "small.en"
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    whisper_vad: bool = True
    whisper_language: str = "en"
    alignment_global_coverage: float = 0.85
    alignment_line_coverage: float = 0.60
    alignment_max_line_seconds: float = 30.0
    alignment_min_line_seconds: float = 0.20
    timeline_lead_in: str = "first"
    timeline_tail: str = "last"
    ffmpeg: str = "ffmpeg"
    ffprobe: str = "ffprobe"
    width: int = 1920
    height: int = 1080
    fps: int = 30
    crf: int = 18
    preset: str = "medium"
    image_mode: str = "cover"
    image_pattern: str = "L{number:03d}"
    chunk_size: int = 24
    low_resolution_warning_ratio: float = 0.75
    motion_enabled: bool = True
    motion_intensity: float = 0.35
    motion_seed: str = "money-atlas"
    captions_enabled: bool = False
    caption_font: str = "Arial"
    caption_font_size: int = 82
    caption_color: str = "&H00FFFFFF"
    caption_outline_color: str = "&H00000000"
    caption_outline: int = 5
    caption_shadow: int = 0
    caption_bold: bool = True
    caption_italic: bool = True
    caption_position: str = "bottom"
    caption_margin_v: int = 105
    caption_max_chars: int = 24
    caption_max_rows: int = 2
    caption_animation_enabled: bool = True
    caption_blur: float = 7.0
    caption_fade_in_ms: int = 180
    caption_fade_out_ms: int = 100
    caption_scale_start: int = 96
    cta_overlay_enabled: bool = False
    cta_overlay_file: Path = Path("assets/subscribe.mp4")
    cta_overlay_count: int = 3
    cta_overlay_position: str = "center-right"
    cta_overlay_width: int = 600
    cta_overlay_margin_x: int = 80
    cta_overlay_margin_y: int = 0
    cta_overlay_audio_volume: float = 0.45
    cta_overlay_safe_start_seconds: float = 30.0
    cta_overlay_safe_end_seconds: float = 30.0
    cta_overlay_min_gap_seconds: float = 45.0
    cta_overlay_seed: str = "money-atlas-cta"
    cta_overlay_chroma_color: str = "0x60FA00"
    cta_overlay_chroma_similarity: float = 0.18
    cta_overlay_chroma_blend: float = 0.08
    tts_enabled: bool = False
    tts_provider: str = "deepgram"
    tts_endpoint: str = "https://api.deepgram.com/v2/speak"
    tts_model: str = "flux-jack-en"
    tts_speed: float = 1.1
    tts_expressivity: int = 0
    tts_encoding: str = "linear16"
    tts_container: str = "wav"
    tts_sample_rate: int = 24000
    tts_chunk_max_chars: int = 1800
    tts_retries: int = 3
    tts_timeout_seconds: float = 120.0
    tts_key_rotation_enabled: bool = True
    deepgram_api_key_1: str = field(default="", repr=False)
    deepgram_api_key_2: str = field(default="", repr=False)
    deepgram_api_key_3: str = field(default="", repr=False)
    slack_notifications_enabled: bool = False
    slack_webhook_url: str = ""
    slack_timeout_seconds: float = 10.0
    slack_retries: int = 3
    progress_enabled: bool = True
    progress_update_seconds: float = 2.0
    slack_progress_enabled: bool = False
    slack_progress_milestones: str = "25,50,75"
    slack_progress_min_interval_seconds: float = 600.0
    eta_warmup_segments: int = 8
    delete_local_after_upload: bool = False
    verify_sync_samples: int = 12
    verify_ssim_threshold: float = 0.30
    duration_tolerance_seconds: float = 0.12

    @classmethod
    def load(cls, env_file: Path | None = None, *, overrides: dict | None = None) -> "Settings":
        values = _read_env_file(env_file or Path(".env"))
        values.update(os.environ)
        mapping = {
            "MONEY_ATLAS_WORKSPACE": "workspace", "DRIVE_ROOT_FOLDER_ID": "drive_root_folder_id",
            "YOUTUBE_COMPLETE_VIDEOS_FOLDER_ID": "youtube_complete_videos_folder_id",
            "GOOGLE_CREDENTIALS_FILE": "credentials_file", "GOOGLE_TOKEN_FILE": "token_file",
            "DRIVE_UPLOAD_TIMELINE": "drive_upload_timeline", "DRIVE_UPLOAD_REPORT": "drive_upload_report",
            "WHISPER_MODEL": "whisper_model", "WHISPER_DEVICE": "whisper_device",
            "WHISPER_COMPUTE_TYPE": "whisper_compute_type", "WHISPER_VAD": "whisper_vad",
            "WHISPER_LANGUAGE": "whisper_language", "ALIGNMENT_GLOBAL_COVERAGE": "alignment_global_coverage",
            "ALIGNMENT_LINE_COVERAGE": "alignment_line_coverage", "ALIGNMENT_MAX_LINE_SECONDS": "alignment_max_line_seconds",
            "ALIGNMENT_MIN_LINE_SECONDS": "alignment_min_line_seconds", "TIMELINE_LEAD_IN": "timeline_lead_in",
            "TIMELINE_TAIL": "timeline_tail", "FFMPEG_PATH": "ffmpeg",
            "FFPROBE_PATH": "ffprobe", "VIDEO_WIDTH": "width", "VIDEO_HEIGHT": "height",
            "VIDEO_FPS": "fps", "VIDEO_CRF": "crf", "VIDEO_PRESET": "preset", "IMAGE_MODE": "image_mode",
            "IMAGE_PATTERN": "image_pattern", "RENDER_CHUNK_SIZE": "chunk_size",
            "LOW_RESOLUTION_WARNING_RATIO": "low_resolution_warning_ratio", "MOTION_ENABLED": "motion_enabled",
            "MOTION_INTENSITY": "motion_intensity", "MOTION_SEED": "motion_seed",
            "CAPTIONS_ENABLED": "captions_enabled", "CAPTION_FONT": "caption_font",
            "CAPTION_FONT_SIZE": "caption_font_size", "CAPTION_COLOR": "caption_color",
            "CAPTION_OUTLINE_COLOR": "caption_outline_color", "CAPTION_OUTLINE": "caption_outline",
            "CAPTION_SHADOW": "caption_shadow", "CAPTION_BOLD": "caption_bold", "CAPTION_ITALIC": "caption_italic",
            "CAPTION_POSITION": "caption_position",
            "CAPTION_MARGIN_V": "caption_margin_v", "CAPTION_MAX_CHARS": "caption_max_chars",
            "CAPTION_MAX_ROWS": "caption_max_rows", "CAPTION_ANIMATION_ENABLED": "caption_animation_enabled",
            "CAPTION_BLUR": "caption_blur", "CAPTION_FADE_IN_MS": "caption_fade_in_ms",
            "CAPTION_FADE_OUT_MS": "caption_fade_out_ms", "CAPTION_SCALE_START": "caption_scale_start",
            "CTA_OVERLAY_ENABLED": "cta_overlay_enabled", "CTA_OVERLAY_FILE": "cta_overlay_file",
            "CTA_OVERLAY_COUNT": "cta_overlay_count", "CTA_OVERLAY_POSITION": "cta_overlay_position",
            "CTA_OVERLAY_WIDTH": "cta_overlay_width", "CTA_OVERLAY_MARGIN_X": "cta_overlay_margin_x",
            "CTA_OVERLAY_MARGIN_Y": "cta_overlay_margin_y",
            "CTA_OVERLAY_AUDIO_VOLUME": "cta_overlay_audio_volume",
            "CTA_OVERLAY_SAFE_START_SECONDS": "cta_overlay_safe_start_seconds",
            "CTA_OVERLAY_SAFE_END_SECONDS": "cta_overlay_safe_end_seconds",
            "CTA_OVERLAY_MIN_GAP_SECONDS": "cta_overlay_min_gap_seconds",
            "CTA_OVERLAY_SEED": "cta_overlay_seed",
            "CTA_OVERLAY_CHROMA_COLOR": "cta_overlay_chroma_color",
            "CTA_OVERLAY_CHROMA_SIMILARITY": "cta_overlay_chroma_similarity",
            "CTA_OVERLAY_CHROMA_BLEND": "cta_overlay_chroma_blend",
            "TTS_ENABLED": "tts_enabled", "TTS_PROVIDER": "tts_provider",
            "TTS_ENDPOINT": "tts_endpoint", "TTS_MODEL": "tts_model",
            "TTS_SPEED": "tts_speed", "TTS_EXPRESSIVITY": "tts_expressivity",
            "TTS_ENCODING": "tts_encoding", "TTS_CONTAINER": "tts_container",
            "TTS_SAMPLE_RATE": "tts_sample_rate",
            "TTS_CHUNK_MAX_CHARS": "tts_chunk_max_chars",
            "TTS_RETRIES": "tts_retries", "TTS_TIMEOUT_SECONDS": "tts_timeout_seconds",
            "TTS_KEY_ROTATION_ENABLED": "tts_key_rotation_enabled",
            "DEEPGRAM_API_KEY_1": "deepgram_api_key_1",
            "DEEPGRAM_API_KEY_2": "deepgram_api_key_2",
            "DEEPGRAM_API_KEY_3": "deepgram_api_key_3",
            "SLACK_NOTIFICATIONS_ENABLED": "slack_notifications_enabled", "SLACK_WEBHOOK_URL": "slack_webhook_url",
            "SLACK_TIMEOUT_SECONDS": "slack_timeout_seconds", "SLACK_RETRIES": "slack_retries",
            "PROGRESS_ENABLED": "progress_enabled", "PROGRESS_UPDATE_SECONDS": "progress_update_seconds",
            "SLACK_PROGRESS_ENABLED": "slack_progress_enabled",
            "SLACK_PROGRESS_MILESTONES": "slack_progress_milestones",
            "SLACK_PROGRESS_MIN_INTERVAL_SECONDS": "slack_progress_min_interval_seconds",
            "ETA_WARMUP_SEGMENTS": "eta_warmup_segments",
            "DELETE_LOCAL_AFTER_UPLOAD": "delete_local_after_upload",
            "VERIFY_SYNC_SAMPLES": "verify_sync_samples",
            "VERIFY_SSIM_THRESHOLD": "verify_ssim_threshold", "DURATION_TOLERANCE_SECONDS": "duration_tolerance_seconds",
        }
        type_map = {f.name: f.type for f in fields(cls)}
        kwargs = {}
        for env_name, name in mapping.items():
            if env_name not in values:
                continue
            raw, typ = values[env_name], type_map[name]
            if typ in (bool, "bool"): kwargs[name] = _bool(raw)
            elif typ in (int, "int"): kwargs[name] = int(raw)
            elif typ in (float, "float"): kwargs[name] = float(raw)
            elif typ in (Path, "Path"): kwargs[name] = Path(raw)
            else: kwargs[name] = raw
        kwargs.update(overrides or {})
        settings = cls(**kwargs)
        settings.validate()
        return settings

    def override(self, **kwargs: object) -> "Settings":
        value = replace(self, **{k: v for k, v in kwargs.items() if v is not None})
        value.validate()
        return value

    def validate(self) -> None:
        problems = []
        if self.fps <= 0: problems.append("VIDEO_FPS must be positive")
        if self.width < 16 or self.height < 16: problems.append("video dimensions are too small")
        if self.crf not in range(0, 52): problems.append("VIDEO_CRF must be 0..51")
        if self.image_mode not in {"cover", "contain", "blur_pad"}: problems.append("IMAGE_MODE must be cover, contain, or blur_pad")
        if not 0 <= self.motion_intensity <= 1: problems.append("MOTION_INTENSITY must be 0..1")
        if not 0 <= self.alignment_global_coverage <= 1: problems.append("global coverage must be 0..1")
        if not 0 <= self.alignment_line_coverage <= 1: problems.append("line coverage must be 0..1")
        if self.timeline_lead_in not in {"first", "black"}: problems.append("TIMELINE_LEAD_IN must be first or black")
        if self.timeline_tail not in {"last", "black"}: problems.append("TIMELINE_TAIL must be last or black")
        if self.caption_font_size <= 0: problems.append("CAPTION_FONT_SIZE must be positive")
        if self.caption_outline < 0: problems.append("CAPTION_OUTLINE must not be negative")
        if self.caption_blur < 0: problems.append("CAPTION_BLUR must not be negative")
        if self.caption_fade_in_ms < 0 or self.caption_fade_out_ms < 0: problems.append("caption fade durations must not be negative")
        if not 1 <= self.caption_scale_start <= 200: problems.append("CAPTION_SCALE_START must be 1..200")
        valid_cta_positions = {
            "top-left", "top-center", "top-right",
            "center-left", "center", "center-right",
            "bottom-left", "bottom-center", "bottom-right",
        }
        if self.cta_overlay_position not in valid_cta_positions:
            problems.append(
                "CTA_OVERLAY_POSITION must be top-left, top-center, top-right, "
                "center-left, center, center-right, bottom-left, bottom-center, or bottom-right"
            )
        if not 1 <= self.cta_overlay_count <= 10:
            problems.append("CTA_OVERLAY_COUNT must be 1..10")
        if self.cta_overlay_width <= 0:
            problems.append("CTA_OVERLAY_WIDTH must be positive")
        if self.cta_overlay_margin_x < 0 or self.cta_overlay_margin_y < 0:
            problems.append("CTA overlay margins must not be negative")
        if not 0 <= self.cta_overlay_audio_volume <= 1:
            problems.append("CTA_OVERLAY_AUDIO_VOLUME must be 0..1")
        if self.cta_overlay_safe_start_seconds < 0 or self.cta_overlay_safe_end_seconds < 0:
            problems.append("CTA overlay safe start/end seconds must not be negative")
        if self.cta_overlay_min_gap_seconds < 0:
            problems.append("CTA_OVERLAY_MIN_GAP_SECONDS must not be negative")
        if not self.cta_overlay_seed.strip():
            problems.append("CTA_OVERLAY_SEED must not be empty")
        chroma = self.cta_overlay_chroma_color.strip().lower()
        try:
            if len(chroma) != 8 or not chroma.startswith("0x"):
                raise ValueError
            int(chroma[2:], 16)
        except ValueError:
            problems.append("CTA_OVERLAY_CHROMA_COLOR must use 0xRRGGBB format")
        if not 0 <= self.cta_overlay_chroma_similarity <= 1:
            problems.append("CTA_OVERLAY_CHROMA_SIMILARITY must be 0..1")
        if not 0 <= self.cta_overlay_chroma_blend <= 1:
            problems.append("CTA_OVERLAY_CHROMA_BLEND must be 0..1")
        if self.cta_overlay_enabled and not self.cta_overlay_file.is_file():
            problems.append(
                f"CTA_OVERLAY_FILE does not exist: {self.cta_overlay_file}"
            )
        if self.tts_provider != "deepgram":
            problems.append("TTS_PROVIDER must be deepgram")
        if not self.tts_endpoint.startswith("https://"):
            problems.append("TTS_ENDPOINT must begin with https://")
        if not self.tts_model.startswith("flux-"):
            problems.append("TTS_MODEL must be a Flux model such as flux-jack-en")
        if not 0.85 <= self.tts_speed <= 1.15:
            problems.append("TTS_SPEED must be between 0.85 and 1.15 for Flux TTS")
        if abs(self.tts_speed * 20 - round(self.tts_speed * 20)) > 1e-9:
            problems.append("TTS_SPEED must use 0.05 increments")
        if self.tts_expressivity not in range(-2, 3):
            problems.append("TTS_EXPRESSIVITY must be -2, -1, 0, 1, or 2")
        if self.tts_encoding != "linear16":
            problems.append("TTS_ENCODING must be linear16 for the Money Atlas WAV pipeline")
        if self.tts_container != "wav":
            problems.append("TTS_CONTAINER must be wav for the Money Atlas WAV pipeline")
        if self.tts_sample_rate not in {8000, 16000, 24000, 32000, 48000}:
            problems.append("TTS_SAMPLE_RATE must be 8000, 16000, 24000, 32000, or 48000")
        if not 100 <= self.tts_chunk_max_chars <= 2000:
            problems.append("TTS_CHUNK_MAX_CHARS must be between 100 and 2000")
        if self.tts_retries < 1:
            problems.append("TTS_RETRIES must be at least 1")
        if self.tts_timeout_seconds <= 0:
            problems.append("TTS_TIMEOUT_SECONDS must be positive")
        deepgram_keys = self.deepgram_api_keys()
        if len(deepgram_keys) != len(set(deepgram_keys)):
            problems.append("DEEPGRAM_API_KEY_1, _2, and _3 must not contain duplicate keys")
        if self.tts_enabled and not deepgram_keys:
            problems.append("At least DEEPGRAM_API_KEY_1 is required when TTS_ENABLED=true")
        if self.slack_timeout_seconds <= 0: problems.append("SLACK_TIMEOUT_SECONDS must be positive")
        if self.slack_retries < 1: problems.append("SLACK_RETRIES must be at least 1")
        if self.progress_update_seconds <= 0: problems.append("PROGRESS_UPDATE_SECONDS must be positive")
        if self.slack_progress_min_interval_seconds < 0: problems.append("SLACK_PROGRESS_MIN_INTERVAL_SECONDS must not be negative")
        if self.eta_warmup_segments < 1: problems.append("ETA_WARMUP_SEGMENTS must be at least 1")
        try:
            milestones = self.progress_milestone_values()
            if not milestones or any(value <= 0 or value >= 100 for value in milestones):
                problems.append("SLACK_PROGRESS_MILESTONES must contain percentages between 1 and 99")
        except ValueError:
            problems.append("SLACK_PROGRESS_MILESTONES must be comma-separated whole numbers")
        if self.slack_notifications_enabled and not self.slack_webhook_url:
            problems.append("SLACK_WEBHOOK_URL is required when Slack notifications are enabled")
        if self.slack_webhook_url and not self.slack_webhook_url.startswith("https://"):
            problems.append("SLACK_WEBHOOK_URL must begin with https://")
        if problems:
            raise PermanentError("Invalid configuration", "; ".join(problems), "Correct the named values in .env or CLI options.")

    def progress_milestone_values(self) -> tuple[int, ...]:
        values = {int(item.strip()) for item in self.slack_progress_milestones.split(",") if item.strip()}
        return tuple(sorted(values))

    def deepgram_api_keys(self) -> tuple[str, ...]:
        return tuple(
            key.strip()
            for key in (
                self.deepgram_api_key_1,
                self.deepgram_api_key_2,
                self.deepgram_api_key_3,
            )
            if key.strip()
        )

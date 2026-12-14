from __future__ import annotations

import json
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from .errors import PermanentError, RetryableError


@dataclass(frozen=True)
class CompletionNotice:
    project_id: str
    final_file: Path
    duration_seconds: float
    width: int
    height: int
    fps: int
    uploaded: bool
    local_deleted: bool = False


@dataclass(frozen=True)
class RenderStartedNotice:
    project_id: str
    width: int
    height: int
    segments: int
    duration_seconds: float


@dataclass(frozen=True)
class RenderProgressNotice:
    project_id: str
    percent: float
    elapsed_seconds: float
    estimated_remaining_seconds: float | None


@dataclass(frozen=True)
class NarrationGeneratedNotice:
    project_id: str
    voice: str
    chunks: int
    duration_seconds: float


Transport = Callable[[str, bytes, float], tuple[int, str]]


def _post_json(url: str, body: bytes, timeout: float) -> tuple[int, str]:
    request = Request(url, data=body, headers={"Content-Type": "application/json; charset=utf-8"}, method="POST")
    try:
        with urlopen(request, timeout=timeout) as response:
            return response.status, response.read().decode("utf-8", errors="replace")
    except HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", errors="replace")


def _clock(seconds: float) -> str:
    total = max(0, round(seconds))
    hours, remainder = divmod(total, 3600)
    minutes, secs = divmod(remainder, 60)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}"


def slack_payload(notice: CompletionNotice) -> dict[str, object]:
    upload_text = "Uploaded to Google Drive" if notice.uploaded else "Local output only"
    cleanup_text = "Deleted" if notice.local_deleted else "Preserved"
    summary = f"Money Atlas completed {notice.project_id}: {notice.final_file.name}"
    return {
        "text": summary,
        "blocks": [
            {
                "type": "header",
                "text": {"type": "plain_text", "text": "✅ Money Atlas video completed", "emoji": True},
            },
            {
                "type": "section",
                "fields": [
                    {"type": "mrkdwn", "text": f"*Project*\n{notice.project_id}"},
                    {"type": "mrkdwn", "text": f"*Video*\n{notice.final_file.name}"},
                    {"type": "mrkdwn", "text": f"*Duration*\n{_clock(notice.duration_seconds)}"},
                    {"type": "mrkdwn", "text": f"*Output*\n{notice.width}×{notice.height} at {notice.fps} FPS"},
                    {"type": "mrkdwn", "text": f"*Delivery*\n{upload_text}"},
                    {"type": "mrkdwn", "text": "*Progress*\n100%"},
                    {"type": "mrkdwn", "text": f"*Local files*\n{cleanup_text}"},
                ],
            },
        ],
    }


def slack_started_payload(notice: RenderStartedNotice) -> dict[str, object]:
    return {
        "text": f"Money Atlas started rendering {notice.project_id}",
        "blocks": [
            {
                "type": "header",
                "text": {"type": "plain_text", "text": "🚀 Money Atlas rendering started", "emoji": True},
            },
            {
                "type": "section",
                "fields": [
                    {"type": "mrkdwn", "text": f"*Project*\n{notice.project_id}"},
                    {"type": "mrkdwn", "text": f"*Resolution*\n{notice.width}×{notice.height}"},
                    {"type": "mrkdwn", "text": f"*Segments*\n{notice.segments}"},
                    {"type": "mrkdwn", "text": f"*Video duration*\n{_clock(notice.duration_seconds)}"},
                    {"type": "mrkdwn", "text": "*Estimated time*\nCalculating…"},
                ],
            },
        ],
    }


def slack_progress_payload(notice: RenderProgressNotice) -> dict[str, object]:
    remaining = (
        _clock(notice.estimated_remaining_seconds)
        if notice.estimated_remaining_seconds is not None
        else "Calculating…"
    )
    return {
        "text": f"Money Atlas {notice.project_id} rendering progress: {notice.percent:.1f}%",
        "blocks": [
            {
                "type": "header",
                "text": {"type": "plain_text", "text": "⏳ Money Atlas rendering update", "emoji": True},
            },
            {
                "type": "section",
                "fields": [
                    {"type": "mrkdwn", "text": f"*Project*\n{notice.project_id}"},
                    {"type": "mrkdwn", "text": f"*Progress*\n{notice.percent:.1f}%"},
                    {"type": "mrkdwn", "text": f"*Elapsed*\n{_clock(notice.elapsed_seconds)}"},
                    {"type": "mrkdwn", "text": f"*Estimated remaining*\n{remaining}"},
                ],
            },
        ],
    }


def slack_narration_payload(notice: NarrationGeneratedNotice) -> dict[str, object]:
    """Build the Slack message sent after TTS narration is validated."""
    return {
        "text": f"Money Atlas narration generated for {notice.project_id}",
        "blocks": [
            {
                "type": "header",
                "text": {
                    "type": "plain_text",
                    "text": "🎙️ Money Atlas narration generated",
                    "emoji": True,
                },
            },
            {
                "type": "section",
                "fields": [
                    {"type": "mrkdwn", "text": f"*Project*\n{notice.project_id}"},
                    {"type": "mrkdwn", "text": f"*Voice*\n{notice.voice}"},
                    {"type": "mrkdwn", "text": f"*Chunks*\n{notice.chunks}"},
                    {"type": "mrkdwn", "text": f"*Duration*\n{_clock(notice.duration_seconds)}"},
                    {"type": "mrkdwn", "text": "*Status*\nReady for transcription"},
                ],
            },
        ],
    }


class SlackNotifier:
    def __init__(self, webhook_url: str, *, timeout: float = 10.0, retries: int = 3,
                 transport: Transport = _post_json, sleeper: Callable[[float], None] = time.sleep):
        self.webhook_url = webhook_url
        self.timeout = timeout
        self.retries = retries
        self.transport = transport
        self.sleeper = sleeper

    def _send(self, payload: dict[str, object]) -> None:
        if not self.webhook_url:
            raise PermanentError("Slack notification is not configured", "SLACK_WEBHOOK_URL is empty.",
                                 "Create a Slack incoming webhook and add its URL to .env.")

        payload = dict(payload)
        fallback_text = str(payload.get("text", "")).strip()
        if "<!channel>" not in fallback_text:
            payload["text"] = f"<!channel> {fallback_text}".strip()

        blocks = list(payload.get("blocks", []))
        has_channel_mention = any(
            isinstance(block, dict)
            and isinstance(block.get("text"), dict)
            and "<!channel>" in str(block["text"].get("text", ""))
            for block in blocks
        )
        if not has_channel_mention:
            channel_mention = {
                "type": "section",
                "text": {
                    "type": "mrkdwn",
                    "text": "<!channel>",
                },
            }
            insert_position = (
                1
                if blocks and isinstance(blocks[0], dict)
                and blocks[0].get("type") == "header"
                else 0
            )
            blocks.insert(insert_position, channel_mention)
        payload["blocks"] = blocks

        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        last_problem = "unknown network error"
        for attempt in range(1, self.retries + 1):
            try:
                status, response = self.transport(self.webhook_url, body, self.timeout)
            except (OSError, TimeoutError, URLError) as exc:
                last_problem = str(exc)
                if attempt < self.retries:
                    self.sleeper(min(4.0, float(2 ** (attempt - 1))))
                    continue
                raise RetryableError("Slack notification failed", last_problem,
                                     "Check the internet connection and Slack webhook, then retry the run or notification.") from exc
            if 200 <= status < 300 and response.strip().lower() == "ok":
                return
            last_problem = f"Slack returned HTTP {status}: {response[:300].strip()}"
            if status == 429 or status >= 500:
                if attempt < self.retries:
                    self.sleeper(min(4.0, float(2 ** (attempt - 1))))
                    continue
                raise RetryableError("Slack notification failed", last_problem,
                                     "Wait briefly and retry; Slack may be temporarily unavailable or rate-limiting requests.")
            raise PermanentError("Slack rejected the notification", last_problem,
                                 "Replace SLACK_WEBHOOK_URL with an active incoming webhook URL.")
        raise RetryableError("Slack notification failed", last_problem,
                             "Check the internet connection and Slack webhook, then retry.")

    def send_started(self, notice: RenderStartedNotice) -> None:
        self._send(slack_started_payload(notice))

    def send_progress(self, notice: RenderProgressNotice) -> None:
        self._send(slack_progress_payload(notice))

    def send_narration_generated(self, notice: NarrationGeneratedNotice) -> None:
        self._send(slack_narration_payload(notice))

    def send_completion(self, notice: CompletionNotice) -> None:
        self._send(slack_payload(notice))

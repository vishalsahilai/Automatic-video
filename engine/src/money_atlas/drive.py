from __future__ import annotations

import hashlib
import mimetypes
import random
import time
from pathlib import Path
from typing import Any, Callable

from .errors import PermanentError, RetryableError
from .models import ProjectPaths

SCOPES = ["https://www.googleapis.com/auth/drive"]
FOLDER_MIME = "application/vnd.google-apps.folder"


def _imports() -> tuple[Any, ...]:
    try:
        from google.oauth2.credentials import Credentials
        from google_auth_oauthlib.flow import InstalledAppFlow
        from google.auth.transport.requests import Request
        from googleapiclient.discovery import build
        from googleapiclient.http import MediaFileUpload, MediaIoBaseDownload
        from googleapiclient.errors import HttpError
        return Credentials, InstalledAppFlow, Request, build, MediaFileUpload, MediaIoBaseDownload, HttpError
    except ImportError as exc:
        raise PermanentError("Google Drive packages are not installed", str(exc), "Activate the virtual environment and run: pip install -e .") from exc


class DriveClient:
    def __init__(
        self,
        credentials_file: Path,
        token_file: Path,
        root_folder_id: str,
        youtube_complete_videos_folder_id: str = "",
    ):
        self.credentials_file = credentials_file
        self.token_file = token_file
        self.root_folder_id = root_folder_id
        self.youtube_complete_videos_folder_id = youtube_complete_videos_folder_id
        self._service: Any = None

    def authenticate(self, interactive: bool = True) -> None:
        Credentials, InstalledAppFlow, Request, build, *_ = _imports()
        credentials = None
        if self.token_file.exists(): credentials = Credentials.from_authorized_user_file(str(self.token_file), SCOPES)
        if credentials and credentials.expired and credentials.refresh_token:
            credentials.refresh(Request())
        if not credentials or not credentials.valid:
            if not interactive:
                raise PermanentError("Google Drive is not authenticated", str(self.token_file), "Run: money-atlas auth")
            if not self.credentials_file.exists():
                raise PermanentError("credentials.json is missing", str(self.credentials_file),
                                     "Download OAuth Desktop credentials from Google Cloud and place the file at this path.")
            flow = InstalledAppFlow.from_client_secrets_file(str(self.credentials_file), SCOPES)
            credentials = flow.run_local_server(port=0, open_browser=True)
        self.token_file.parent.mkdir(parents=True, exist_ok=True)
        self.token_file.write_text(credentials.to_json(), encoding="utf-8")
        self._service = build("drive", "v3", credentials=credentials, cache_discovery=False)

    @property
    def service(self) -> Any:
        if self._service is None: self.authenticate(interactive=False)
        return self._service

    def _retry(self, operation: Callable[[], Any], description: str, attempts: int = 5) -> Any:
        *_, HttpError = _imports()
        for attempt in range(attempts):
            try: return operation()
            except HttpError as exc:
                status = getattr(exc.resp, "status", 0)
                if status not in {429, 500, 502, 503, 504}:
                    raise PermanentError(f"Drive {description} failed", str(exc), "Check IDs, permissions, OAuth scopes, and folder structure.") from exc
                last = exc
            except (TimeoutError, ConnectionError, OSError) as exc: last = exc
            if attempt + 1 < attempts: time.sleep(min(8.0, (2 ** attempt) + random.random()))
        raise RetryableError(f"Drive {description} failed after {attempts} attempts", str(last), "Check the network and retry the command.")

    @staticmethod
    def _escape(value: str) -> str: return value.replace("'", "\\'")

    def children(self, parent_id: str) -> list[dict[str, Any]]:
        results, token = [], None
        while True:
            response = self._retry(lambda: self.service.files().list(
                q=f"'{parent_id}' in parents and trashed = false", fields="nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime)",
                pageSize=1000, pageToken=token).execute(), "folder listing")
            results.extend(response.get("files", [])); token = response.get("nextPageToken")
            if not token: return results

    def child_folder(self, parent_id: str, name: str, create: bool = False) -> str:
        matches = [item for item in self.children(parent_id) if item["name"] == name and item["mimeType"] == FOLDER_MIME]
        if len(matches) > 1:
            raise PermanentError("Drive folder is ambiguous", f"Multiple '{name}' folders under parent {parent_id}.", "Keep exactly one folder with this name.")
        if matches: return matches[0]["id"]
        if not create:
            raise PermanentError("Drive folder was not found", name, "Create the required MoneyAtlas/Projects/project/input/output folder structure.")
        body = {"name": name, "mimeType": FOLDER_MIME, "parents": [parent_id]}
        return self._retry(lambda: self.service.files().create(body=body, fields="id").execute(), "folder creation")["id"]

    def projects_folder(self) -> str:
        if not self.root_folder_id:
            raise PermanentError("DRIVE_ROOT_FOLDER_ID is not configured", "The root Drive folder ID is empty.", "Set it in .env to the MoneyAtlas folder ID.")
        return self.child_folder(self.root_folder_id, "Projects")

    def project_folder(self, project_id: str) -> str: return self.child_folder(self.projects_folder(), project_id)

    def list_projects(self) -> list[str]:
        return sorted(item["name"] for item in self.children(self.projects_folder()) if item["mimeType"] == FOLDER_MIME)

    def _download_file(self, file_id: str, destination: Path) -> None:
        *_, MediaIoBaseDownload, _ = _imports()
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_suffix(destination.suffix + ".part")
        with temporary.open("wb") as handle:
            downloader = MediaIoBaseDownload(handle, self.service.files().get_media(fileId=file_id))
            done = False
            while not done: _, done = self._retry(downloader.next_chunk, f"download of {destination.name}")
        temporary.replace(destination)

    def download_project(self, project_id: str, destination: Path) -> list[Path]:
        project = self.project_folder(project_id)
        input_id = self.child_folder(project, "input")
        items = self.children(input_id)
        files = [
            item
            for item in items
            if item["mimeType"] != FOLDER_MIME
        ]

        local_paths = ProjectPaths(
            project_id,
            destination.parent,
        )
        accepted_image_names = {
            path.name
            for path in local_paths.image_candidates
        }
        image_folders = [
            item
            for item in items
            if (
                item["mimeType"] == FOLDER_MIME
                and item["name"] in accepted_image_names
            )
        ]
        if len(image_folders) != 1:
            supported = ", ".join(
                path.name
                for path in local_paths.image_candidates
            )
            found = ", ".join(
                item["name"]
                for item in image_folders
            ) or "none"
            raise PermanentError(
                "Drive images folder is missing or ambiguous",
                f"Project {project_id}; matching folders: {found}",
                f"Keep exactly one supported folder: {supported}.",
            )

        image_folder = image_folders[0]
        image_items = self.children(image_folder["id"])
        relative_image_folder = image_folder["name"]
        downloadable = [
            *((item, "") for item in files),
            *(
                (item, relative_image_folder)
                for item in image_items
                if item["mimeType"] != FOLDER_MIME
            ),
        ]

        downloaded: list[Path] = []
        for item, relative_folder in downloadable:
            target = destination / relative_folder / item["name"]
            # Drive MD5 makes unchanged files cheap to reuse.
            if target.exists() and item.get("size") == str(target.stat().st_size):
                local_md5 = hashlib.md5(target.read_bytes(), usedforsecurity=False).hexdigest()
                if not item.get("md5Checksum") or item["md5Checksum"] == local_md5:
                    downloaded.append(target)
                    continue
            self._download_file(item["id"], target)
            downloaded.append(target)
        return downloaded

    def _upload_file(self, folder_id: str, path: Path) -> str:
        *_, MediaFileUpload, _, _ = _imports()
        existing = {item["name"]: item for item in self.children(folder_id)}
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        media = MediaFileUpload(str(path), mimetype=mime, resumable=True)
        try:
            if path.name in existing:
                request = lambda: self.service.files().update(
                    fileId=existing[path.name]["id"],
                    media_body=media,
                    fields="id,name",
                ).execute()
            else:
                body = {"name": path.name, "parents": [folder_id]}
                request = lambda: self.service.files().create(
                    body=body,
                    media_body=media,
                    fields="id,name",
                ).execute()
            return self._retry(request, f"upload of {path.name}")["id"]
        finally:
            stream = media.stream()
            if not stream.closed:
                stream.close()

    def upload_outputs(self, project_id: str, files: list[Path]) -> list[str]:
        output_id = self.child_folder(self.project_folder(project_id), "output", create=True)
        return [self._upload_file(output_id, path) for path in files]

    def _completed_project_folder(self, project_id: str) -> str:
        if not self.youtube_complete_videos_folder_id:
            raise PermanentError(
                "YOUTUBE_COMPLETE_VIDEOS_FOLDER_ID is not configured",
                "The YouTube complete-videos folder ID is empty.",
                "Set YOUTUBE_COMPLETE_VIDEOS_FOLDER_ID in .env.",
            )
        return self.child_folder(
            self.youtube_complete_videos_folder_id,
            project_id,
            create=True,
        )

    @staticmethod
    def _require_local_file(
        path: Path,
        *,
        label: str,
        suffix: str,
    ) -> None:
        if not path.is_file():
            raise PermanentError(
                f"{label} is missing",
                str(path),
                f"Create the {label.lower()} before uploading the completed project.",
            )
        if path.suffix.lower() != suffix:
            raise PermanentError(
                f"{label} has an unsupported file type",
                str(path),
                f"Use a {suffix} file.",
            )

    def upload_completed_project(
        self,
        project_id: str,
        video: Path,
        script: Path,
    ) -> dict[str, str]:
        self._require_local_file(
            video,
            label="Final video",
            suffix=".mp4",
        )
        self._require_local_file(
            script,
            label="Narration script",
            suffix=".txt",
        )

        project_folder_id = self._completed_project_folder(project_id)
        video_id = self._upload_file(project_folder_id, video)
        script_id = self._upload_file(project_folder_id, script)
        return {
            "video": video_id,
            "script": script_id,
        }

    def upload_final_video(self, project_id: str, video: Path) -> str:
        # Backward-compatible wrapper for callers that have not yet been
        # updated to upload_completed_project().
        project_folder_id = self._completed_project_folder(project_id)
        return self._upload_file(project_folder_id, video)

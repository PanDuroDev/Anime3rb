"""yt-dlp on Android, called by YtDlp.kt.

The app comes with one release of yt-dlp. YouTube changes often, so newer
official ones are downloaded from GitHub (3 MB), checked against the release's
published SHA-256, and used from the app's next start.
"""

import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.request
import zipfile

RELEASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/"
MAX_PROGRAM_BYTES = 30 * 1024 * 1024
DAY = 24 * 60 * 60

_folder = None
_yt_dlp = None
_lock = threading.Lock()
_updating = threading.Lock()


def keep_in(folder):
    global _folder
    _folder = folder


def _numbers(version):
    """2026.12.02 and 2026.12.2 are the same release."""
    return tuple(int(part) for part in re.findall(r"\d+", version))


def _bundled_version():
    try:
        from importlib.metadata import version

        return _numbers(version("yt-dlp"))
    except Exception:
        return ()


def _downloaded():
    return os.path.join(_folder, "yt-dlp.zip")


def _downloaded_version():
    try:
        with zipfile.ZipFile(_downloaded()) as program:
            text = program.read("yt_dlp/version.py").decode()
        return _numbers(re.search(r"__version__\s*=\s*'([^']+)'", text).group(1))
    except Exception:
        return ()


def _load():
    global _yt_dlp
    with _lock:
        if _yt_dlp is None:
            newer = _downloaded_version() > _bundled_version()
            if newer:
                sys.path.insert(0, _downloaded())
            try:
                import yt_dlp
            except Exception:
                if not newer:
                    raise
                # The download doesn't work here: back to the app's own.
                sys.path.remove(_downloaded())
                for name in [name for name in sys.modules if name.split(".")[0] == "yt_dlp"]:
                    del sys.modules[name]
                os.remove(_downloaded())
                import yt_dlp
            _yt_dlp = yt_dlp
        return _yt_dlp


def _fetch(name, limit):
    with urllib.request.urlopen(RELEASE + name, timeout=30) as answer:
        data = answer.read(limit + 1)
    if len(data) > limit:
        raise ValueError(name + " is too large")
    return data


def update():
    """Downloads the latest release if it is newer than what is here."""
    os.makedirs(_folder, exist_ok=True)
    wanted = next(
        line.split()[0].lower()
        for line in _fetch("SHA2-256SUMS", 64 * 1024).decode().splitlines()
        if line.split()[1:] == ["yt-dlp"]
    )
    path = _downloaded()
    if os.path.exists(path):
        with open(path, "rb") as program:
            if hashlib.sha256(program.read()).hexdigest() == wanted:
                return False
    data = _fetch("yt-dlp", MAX_PROGRAM_BYTES)
    if hashlib.sha256(data).hexdigest() != wanted:
        raise ValueError("yt-dlp doesn't match its published hash")
    with open(path + ".part", "wb") as program:
        program.write(data)
    os.replace(path + ".part", path)
    return True


def _update_when_old(failed):
    """Once a week, or a day after the last look when yt-dlp just failed."""
    if not _updating.acquire(blocking=False):
        return
    try:
        mark = os.path.join(_folder, "checked")
        age = time.time() - os.path.getmtime(mark) if os.path.exists(mark) else None
        # The app's own copy is new when the app is; the first look can wait for a failure.
        if age is None and not failed:
            os.makedirs(_folder, exist_ok=True)
            open(mark, "w").close()
        elif age is None or age > (DAY if failed else 7 * DAY):
            os.makedirs(_folder, exist_ok=True)
            open(mark, "w").close()
            update()
    except Exception as error:
        print("yt-dlp could not be updated:", error)
    finally:
        _updating.release()


def _options(**more):
    return {
        "quiet": True,
        "no_warnings": True,
        "cachedir": False,
        "noplaylist": True,
        "socket_timeout": 20,
        # Rust fetches the song over IPv4 too: YouTube ties a link to one address.
        "source_address": "0.0.0.0",
        **more,
    }


def _entries(address, limit):
    with _load().YoutubeDL(_options(extract_flat=True, playlistend=limit)) as program:
        found = program.extract_info(address, download=False)
    keys = ("id", "title", "channel", "duration", "live_status")
    return {"entries": [{key: entry.get(key) for key in keys} for entry in found["entries"] if entry]}


def _answer(kind, value):
    if kind == "search":
        return _entries("ytsearch25:" + value, 25)
    if kind == "playlist" and re.fullmatch(r"[A-Za-z0-9_-]{10,64}", value):
        return _entries("https://www.youtube.com/playlist?list=" + value, 30)
    if kind == "audio" and re.fullmatch(r"[A-Za-z0-9_-]{11}", value):
        options = _options(
            format="140/bestaudio[ext=m4a][protocol^=http]/bestaudio[protocol^=http]",
            extractor_args={"youtube": {"skip": ["hls", "dash"]}},
        )
        with _load().YoutubeDL(options) as program:
            return {"url": program.extract_info("https://www.youtube.com/watch?v=" + value, download=False)["url"]}
    raise ValueError("Unknown question")


def ask(kind, value):
    """The answer as JSON; {"error": ...} when there is none."""
    failed = False
    try:
        answer = _answer(kind, value)
    except Exception as error:
        failed = True
        answer = {"error": str(error)[:300] or type(error).__name__}
    threading.Thread(target=_update_when_old, args=(failed,), daemon=True).start()
    return json.dumps(answer)

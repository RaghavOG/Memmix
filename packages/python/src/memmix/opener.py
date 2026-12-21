from __future__ import annotations

import subprocess
import sys
import webbrowser
from urllib.parse import urlparse


def is_http_url(url: str) -> bool:
    try:
        parsed = urlparse(str(url))
    except Exception:
        return False
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


def open_http_url(url: str) -> bool:
    """Open an http(s) URL in the default browser.

    Anything that does not parse as an http(s) URL is refused. On Windows the URL is handed to
    ``rundll32 url.dll,FileProtocolHandler`` directly, never through cmd.exe.
    """
    if not is_http_url(url):
        return False
    if sys.platform == "win32":
        try:
            subprocess.Popen(["rundll32", "url.dll,FileProtocolHandler", url])
            return True
        except OSError:
            return False
    try:
        return bool(webbrowser.open(url))
    except Exception:
        return False

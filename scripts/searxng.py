"""Install a pinned SearXNG release and serve its JSON search on loopback."""
import fcntl
import hashlib
import json
import logging
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.request

REV = "34c191342322802232b0769e07c3bf5c48e22a93"
SHA256 = "dc54a3f34ab98f4a37ee3629fcd30920855f160257155ffa691930d9fe7fc5da"
ROOT = Path.cwd()
SOURCE = ROOT / ("searxng-" + REV)
PYTHON = ROOT / REV / "bin/python"


def install():
    with open("install.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not Path("secret").exists():
            Path("secret").write_text(secrets.token_hex(32))
        if not SOURCE.exists():
            url = "https://codeload.github.com/searxng/searxng/tar.gz/" + REV
            with urllib.request.urlopen(url, timeout=60) as response:
                archive = response.read(32 * 1024 * 1024)
            if hashlib.sha256(archive).hexdigest() != SHA256:
                raise ValueError("SearXNG archive checksum mismatch")
            with tempfile.TemporaryDirectory(dir=ROOT) as staging:
                path = Path(staging) / "source.tar.gz"
                path.write_bytes(archive)
                with tarfile.open(path) as tar:
                    tar.extractall(staging, filter="data")
                (Path(staging) / SOURCE.name).rename(SOURCE)
        ready = ROOT / REV / ".installed"
        if not ready.exists() or not PYTHON.exists():
            req = str(SOURCE / "requirements.txt")
            if shutil.which("uv"):
                subprocess.run(["uv", "venv", "--clear", REV], check=True, stdout=sys.stderr)
                cmd = ["uv", "pip", "install", "--python", str(PYTHON)]
            else:
                subprocess.run([sys.executable, "-m", "venv", REV], check=True)
                cmd = [str(PYTHON), "-m", "pip", "install"]
            subprocess.run(cmd + ["-r", req], check=True, stdout=sys.stderr)
            ready.touch()


def serve():
    engines = ["bing", "yahoo", "360search", "yandex", "startpage", "mojeek"]
    outgoing = {"request_timeout": 7.0}
    proxy = os.getenv("HTTPS_PROXY") or os.getenv("HTTP_PROXY")
    if proxy:
        outgoing["proxies"] = {"all://": [proxy]}
    settings = {
        "use_default_settings": {"engines": {"keep_only": engines}},
        "engines": [{"name": name, "disabled": False} for name in engines],
        "server": {"secret_key": Path("secret").read_text()},
        "search": {"formats": ["html", "json"]},
        "outgoing": outgoing,
    }
    sys.path.insert(0, str(SOURCE))
    with tempfile.NamedTemporaryFile(mode="w", dir=ROOT, suffix=".yml") as config:
        json.dump(settings, config)
        config.flush()
        os.environ["SEARXNG_SETTINGS_PATH"] = config.name
        from searx.webapp import app
    from werkzeug.serving import make_server, WSGIRequestHandler
    from werkzeug.wrappers import Response

    # Upstream warnings can include the search query and full request URL.
    logging.disable(logging.CRITICAL)
    token = secrets.token_hex(32)

    def local(environ, start):
        if not secrets.compare_digest(environ.get("HTTP_AUTHORIZATION", ""), "Bearer " + token):
            return Response(status=403)(environ, start)
        if environ["PATH_INFO"] == "/healthz":
            return Response("ok")(environ, start)
        if environ["PATH_INFO"] != "/search":
            return Response(status=404)(environ, start)
        environ["HTTP_X_REAL_IP"] = "127.0.0.1"
        return app(environ, start)

    class QuietHandler(WSGIRequestHandler):
        def log_request(self, *args, **kwargs):
            pass

    server = make_server("127.0.0.1", 0, local, threaded=True, request_handler=QuietHandler)
    print(json.dumps({"port": server.server_port, "token": token}), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    os.umask(0o077)
    if len(sys.argv) == 1:
        parent = os.getppid()
        install()
        os.execv(PYTHON, [str(PYTHON), "-I", __file__, str(parent)])

    def watch_parent():
        while os.getppid() == int(sys.argv[1]):
            time.sleep(2)
        os._exit(0)

    threading.Thread(target=watch_parent, daemon=True).start()
    serve()

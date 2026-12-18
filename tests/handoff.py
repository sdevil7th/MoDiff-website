"""Start an isolated, loopback-only archived MoDiff for the optional handoff test."""
import asyncio
import os
import socket
import sys
import threading
from pathlib import Path
from types import SimpleNamespace

app = Path.cwd().resolve()
output = (Path(__file__).resolve().parents[1] / "output" / "handoff").resolve()
assert app.is_relative_to(output) and app.name == "app"
assert not any((app / name).exists() for name in ("config.ini", ".env", ".git", "test-run"))
assert os.environ.get("HF_HUB_OFFLINE") == "1"
sys.path.insert(0, str(app))


def offline(event, args):
    if event == "socket.connect" and isinstance(args[1], tuple):
        if args[1][0] not in ("127.0.0.1", "::1", "localhost"):
            raise RuntimeError("External connection blocked for the handoff test")


def stop_on_stdin(loop, stopped):
    def wait():
        sys.stdin.readline()
        loop.call_soon_threadsafe(stopped.set)

    threading.Thread(target=wait, daemon=True).start()


sys.addaudithook(offline)
from scripts import run_node_ux_backend as ux
from modiff.config import CONFIG

assert Path(CONFIG.paths["app_root"]).resolve() == app and not CONFIG.hf.get("token")
CONFIG.hf["online_status"] = "Offline"
ux.install_stop_handlers = stop_on_stdin
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
print("Archive PID", os.getpid(), "path", app, flush=True)
asyncio.run(ux.serve(SimpleNamespace(root=app / "test-run", port=port, hf_git=False)))

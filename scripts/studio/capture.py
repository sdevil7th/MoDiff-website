"""Maintainer tool. Read public authoring metadata in a fresh, offline source archive.
No network listener, model load, generation, user's extension folder or browser session.
"""
import asyncio
import gzip
import json
import os
from pathlib import Path
import re
import sys
from types import SimpleNamespace

app = Path.cwd().resolve()
if not (app / "modiff" / "server.py").is_file() or any((app / name).exists() for name in ("config.ini", ".env", ".git")):
    raise SystemExit("Run only inside a fresh archive of the pinned backend.")
scratch = app.parent / "isolated"
scratch.mkdir(exist_ok=True)
for key in list(os.environ):
    if key.startswith(("HF_", "HUGGING", "MODIFF_", "TORCH_", "TRANSFORMERS_")):
        os.environ.pop(key)
for key in ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "HF_HOME", "TORCH_HOME"):
    os.environ[key] = str(scratch)
os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", DO_NOT_TRACK="1",
                  CUDA_VISIBLE_DEVICES="-1")

def offline(event, args):
    if event in {"socket.connect", "socket.bind", "socket.getaddrinfo"}:
        raise RuntimeError("Network unavailable in metadata capture")

loop = asyncio.new_event_loop()
sys.addaudithook(offline)
sys.path.insert(0, str(app))
from modiff.config import CONFIG
assert Path(CONFIG.paths["app_root"]) == app and not CONFIG.hf.get("token")
CONFIG.hf["online_status"] = "Offline"
CONFIG.paths["data"] = str(scratch / "data")
for name in ("images", "videos", "audio", "models", "temp"):
    CONFIG.paths[name] = str(scratch / "data" / name)
    Path(CONFIG.paths[name]).mkdir(parents=True, exist_ok=True)
CONFIG.paths["upscalers"] = str(scratch / "data/models/upscalers")
from modiff.custom_extensions import ExtensionStore
init = ExtensionStore.__init__
def isolate(self, path=None):
    init(self, path or scratch / "custom")

ExtensionStore.__init__ = isolate
from modiff.server import server
from modiff.task_authoring import resolve_task_starter
from modiff.operation_starters import resolve_operation_starter

def describe(starter):
    starter["nodes"] = [
        {"operation": n["operation"], "node": server._describe_registered_node(n["module"], n["action"], n)}
        for n in starter["nodes"]
    ]

def write(name, value):
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    if re.search(rb'(?i)(?:[a-z]:\\\\|/users/|/home/|hf_[A-Za-z0-9]{20}|https?://127[.]|localhost:)', raw):
        raise RuntimeError(f"Inspect {name} before release")
    packed = gzip.compress(raw, mtime=0)
    (app.parent / f"{name}.json.gz").write_bytes(packed)
    print(name, len(raw), len(packed))

async def capture():
    nodes = json.loads((await server.nodes(SimpleNamespace(match_info={}))).body)
    nodes["instance"] = "browser-editor"
    write("nodes", nodes)
    caps = server._build_model_capabilities_payload()
    print(list(caps))
    write("catalog", caps)
    starters = {}
    tasks = sorted({entry["task"] for pipeline in caps["pipelineSupport"] for entry in pipeline["tasks"] if entry["operationIds"]})
    for task in tasks:
        try:
            bound = resolve_task_starter(server.modules, caps, {"task": task},
                                         installed=lambda _: False, inspect_resources=lambda _: {})
            describe(bound["starter"])
            starters[task] = bound
        except ValueError as exc:
            print("Unavailable starter", task, exc)
    print("Tasks", len(starters), "/", len(tasks))
    write("tasks", starters)
    operations = {}
    for pipeline in caps["pipelineSupport"]:
        for item in pipeline["tasks"]:
            if not item["operationIds"]:
                continue
            for profile in ["", *item["executionProfileIds"]]:
                selection = {"pipelineClass": pipeline["pipelineClass"], "task": item["task"]}
                if profile:
                    selection["executionProfileId"] = profile
                try:
                    starter = resolve_operation_starter(server.modules, caps["operationContracts"], selection)
                    describe(starter)
                    operations["/".join([pipeline["pipelineClass"], item["task"], profile])] = starter
                except ValueError:
                    continue
    print("Operations", len(operations))
    write("operations", operations)

try:
    loop.run_until_complete(capture())
finally:
    loop.close()

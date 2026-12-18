"""Run from repo root with Python 3 and stock geckodriver on PATH.

python3 tests/firefox-check.py           # packaged Studio and capability checks
python3 tests/firefox-check.py --live    # also download ~596 MB for seven CPU tools
"""
import argparse
import base64
import contextlib
import hashlib
import http.client
import http.server
import json
import platform
import re
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path


HOST = "127.0.0.1"
DIST = Path("dist").resolve()
OUT = Path("output/firefox-check")
BOAT = Path("output/playwright/live/bonsai-821.png")
LINE = Path("output/v03/vision/text.png")
VOICE = Path("output/assist/voice.wav")
TASKS = ("Predict depth", "Describe image", "Improve prompt", "Transcribe audio",
         "Detect objects", "Remove background", "Read text")


def build_id():
    # Same digest as tests/browser-options.mjs.
    digest = hashlib.sha256()
    names = (p.relative_to(DIST).as_posix() for p in DIST.rglob("*") if p.is_file())
    for name in sorted(names):
        digest.update(name.encode() + b"\0")
        digest.update(hashlib.sha256((DIST / name).read_bytes()).digest())
    return digest.hexdigest()


class Site(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm"}

    def __init__(self, *args):
        super().__init__(*args, directory=str(DIST))

    def send_head(self):
        path = Path(self.translate_path(self.path)).resolve()
        if DIST not in path.parents and path != DIST:
            return self.send_error(403)
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)

    def end_headers(self):
        # Only the reviewed CPU worker needs network access to load its weights.
        policy = "connect-src 'self' blob: data:"
        if self.server.live and self.path.startswith("/assets/assist.worker-"):
            policy += " https://huggingface.co https://*.hf.co"
        self.send_header("Content-Security-Policy", policy + "; form-action 'none'")
        super().end_headers()

    def log_message(self, *args):
        pass


def free_port():
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        return sock.getsockname()[1]


@contextlib.contextmanager
def firefox(origin, record):
    port = free_port()

    def call(route, data=None, method="POST"):
        with contextlib.closing(http.client.HTTPConnection(HOST, port, timeout=55)) as conn:
            conn.request(method, route, None if data is None else json.dumps(data).encode(),
                         {"Content-Type": "application/json"})
            response = conn.getresponse()
            result = json.loads(response.read())["value"]
            if response.status >= 400:
                raise RuntimeError(result["message"][:300])
            return result

    session = None
    args = ["geckodriver", "--host", HOST, "--port", str(port),
            "--websocket-port", str(free_port()), "--log", "error"]
    with (OUT / "driver.log").open("w") as log:
        driver = subprocess.Popen(args, stdout=log, stderr=subprocess.STDOUT)
        try:
            for _ in range(40):
                if driver.poll() is not None:
                    raise RuntimeError("geckodriver exited. See driver.log.")
                try:
                    if call("/status", method="GET")["ready"]:
                        break
                except ConnectionRefusedError:
                    pass
                time.sleep(.25)
            else:
                raise TimeoutError("geckodriver startup")
            caps = {"browserName": "firefox", "moz:firefoxOptions": {"args": ["-headless"]}}
            current = call("/session", {"capabilities": {"alwaysMatch": caps}})
            session = "/session/" + current["sessionId"]
            record["browser"] = current["capabilities"]["browserVersion"]
            call(session + "/timeouts", {"pageLoad": 45000, "script": 20000})
            call(session + "/url", {"url": origin + "/"})

            def run(script, *values):
                return call(session + "/execute/sync", {"script": script, "args": values})

            yield run
        finally:
            if session:
                with contextlib.suppress(Exception):
                    call(session, method="DELETE")
            if driver.poll() is None:
                driver.terminate()
                try:
                    driver.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    driver.kill()
                    driver.wait(timeout=5)


def wait(run, label, script, *args, timeout=25):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = run(script, *args)
        if result:
            return result
        time.sleep(.25)
    raise TimeoutError(label)


def check_site(run, record):
    wait(run, "Studio starter", """
        const frame = document.querySelector('iframe')
        const starter = frame?.contentDocument?.querySelector('[data-testid="workflow-task-text_to_image"]')
        if (!starter || !document.querySelector('[aria-label="Export draft"]:enabled')) return false
        starter.click()
        return true
    """)
    record["studio"] = wait(run, "Studio graph", """
        const doc = document.querySelector('iframe').contentDocument
        const nodes = doc.querySelectorAll('.react-flow__node').length
        const disabled = doc.querySelector('[data-testid="studio-run"]')?.disabled
        return nodes === 4 && disabled && { nodes, disabled }
    """)
    run("""document.querySelector('nav [data-page="models"]').click()""")
    status = record["device"] = wait(run, "Models status", """
        const status = document.querySelector('.local-checks [role=status]')
        const label = status?.querySelector('b').textContent.trim()
        if (!label || label.includes('Checking')) return false
        const cpu = [...document.querySelectorAll('.model-card')]
            .filter(c => c.querySelector('.model-top').textContent.trim() === 'CPU' && c.querySelector('button:enabled'))
            .map(c => c.querySelector('h2').textContent.trim())
        return { label, detail: status.querySelector('small').textContent,
                 secure: isSecureContext, webgpu: !!navigator.gpu, cpu }
    """)
    if not status["secure"] or sorted(status["cpu"]) != sorted(TASKS):
        raise RuntimeError("Missing secure context or CPU tools")
    run("""document.querySelector('nav [data-page="playground"]').click()""")
    action = status["action"] = wait(run, "Playground device status", """
        return document.querySelector('.generator .bottom button:enabled')?.textContent.trim()
    """)
    # If stock Firefox exposes hardware WebGPU, record it without exercising it.
    if status["label"] == "WebGPU unavailable":
        if not status["detail"] or action != "Check WebGPU again":
            raise RuntimeError("Missing WebGPU fallback")
    elif not status["webgpu"] or status["label"] != "WebGPU available" or action != "Generate image":
        raise RuntimeError("Inconsistent device status")


def choose_file(run, path):
    # Pass bytes over loopback WebDriver. Snap Firefox never needs access to
    # the checkout, and the web server only exposes the packaged dist tree.
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    old = run("""
        const [encoded, name, type] = arguments
        const input = document.querySelector(type === 'image/png' ? '.canvas-bar input[type=file]' : '.audio-file')
        const previous = document.querySelector('.hero').src
        const dt = new DataTransfer()
        const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
        dt.items.add(new File([bytes], name, {type}))
        input.files = dt.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return previous
    """, encoded, path.name, "audio/wav" if path == VOICE else "image/png")
    if path != VOICE:
        wait(run, path.name, """
            const img = document.querySelector('.hero')
            return img.src !== arguments[0] && img.src.startsWith('blob:') && img.complete && img.naturalWidth
        """, old)


def run_tool(run, task, result):
    if task == "Read text":
        choose_file(run, LINE)
    before = run("""
        const button = [...document.querySelectorAll('.quick-tools button:enabled')]
          .find(b => b.textContent.trim() === arguments[0])
        button.click()
        return document.querySelector('#prompt').value
    """, task)
    wait(run, "CPU consent", """
        const dialog = document.querySelector('dialog[open]')
        return dialog?.ariaLabel === arguments[0] && dialog.querySelector('.local-consent').textContent.includes('CPU')
    """, task)
    if task == "Transcribe audio":
        choose_file(run, VOICE)
    wait(run, "Run on device", """
        const button = document.querySelector('dialog[open] button.gold:enabled')
        if (button?.textContent.trim() !== 'Run on device') return false
        button.click()
        return true
    """)
    outcome = wait(run, task, """
        const dialog = document.querySelector('dialog[open]')
        const error = dialog.querySelector('[role=alert]')?.textContent
        if (error) return { error }
        const image = dialog.querySelector('.map-result')
        const text = dialog.querySelector('[aria-label="Review suggestion"]')?.value.trim()
        if (image && image.complete && image.naturalWidth)
            return { dimensions: [image.naturalWidth, image.naturalHeight], text: text || '' }
        if (!image && text) return { text }
    """, timeout=240)
    result.update(outcome)
    if "error" in outcome:
        return
    if task in ("Predict depth", "Remove background", "Detect objects") and outcome.get("dimensions") != [1024, 1024]:
        raise RuntimeError("Unexpected preview dimensions")
    if task == "Remove background":
        run("""document.querySelector('.variant-switch button[aria-pressed=false]').click()""")
        result["mask"] = wait(run, "Mask preview", """
            const img = document.querySelector('.map-result')
            return img.alt.startsWith('Foreground mask') && img.complete && img.naturalWidth && [img.naturalWidth, img.naturalHeight]
        """)
        if result["mask"] != result["dimensions"]:
            raise RuntimeError("Unexpected mask dimensions")
    if task == "Detect objects" and not re.search(r"\bboat\b", outcome["text"], re.I):
        raise RuntimeError("Expected a boat")
    if task == "Read text":
        result["exact"] = outcome["text"] == "A blue lake"
        if re.sub(r"\s", "", outcome["text"]).removesuffix(".") != "Abluelake":
            raise RuntimeError("OCR mismatch")
    if run("return document.querySelector('#prompt').value") != before:
        raise RuntimeError("Tool modified prompt without consent")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--live", action="store_true", help="authorize all seven CPU model downloads")
    live = parser.parse_args().live
    OUT.mkdir(parents=True, exist_ok=True)
    report = OUT / ("live.json" if live else "smoke.json")
    record = {"live": live, "host": platform.system(), "arch": platform.machine(), "tasks": {}, "ok": False}

    def save():
        report.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")

    try:
        if not (DIST / "index.html").is_file():
            raise FileNotFoundError("Build dist before running this check")
        record["build"] = build_id()
        if live:
            record["fixtures"] = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (BOAT, LINE, VOICE)}
        with http.server.ThreadingHTTPServer((HOST, 0), Site) as server:
            server.live = live
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                with firefox(f"http://{HOST}:{server.server_port}", record) as run:
                    check_site(run, record)
                    save()
                    if live:
                        choose_file(run, BOAT)
                        run("""
                            const prompt = document.querySelector('#prompt')
                            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
                              .set.call(prompt, 'A red sailboat on a calm mountain lake')
                            prompt.dispatchEvent(new Event('input', { bubbles: true }))
                        """)
                        for task in TASKS:
                            result = record["tasks"][task] = {}
                            start = time.monotonic()
                            try:
                                run_tool(run, task, result)
                            except Exception as error:
                                result["error"] = str(error)[:300]
                            result["elapsed"] = round((time.monotonic() - start) * 1000)
                            save()
                            run("""document.querySelector('dialog[open] [aria-label="Close"]')?.click()""")
                            wait(run, "Closing tool", "return !document.querySelector('dialog[open]')")
            finally:
                server.shutdown()
        record["ok"] = all("error" not in result for result in record["tasks"].values())
    except Exception as error:
        record["error"] = str(error)[:300]
    finally:
        save()
        print(json.dumps(record), flush=True)
    return 0 if record["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())

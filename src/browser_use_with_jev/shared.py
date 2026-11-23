"""Persistent, bounded stdio client for the single JavaScript decision core."""

import atexit
import json
import os
import selectors
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path


class SharedCoreError(RuntimeError):
    """Safe error without page data, provider responses or subprocess stderr."""


class SharedCore:
    def __init__(self, *, timeout=5.0, node=None):
        self.timeout = timeout
        self.node = node
        self._process = None
        self._lock = threading.RLock()
        self._owner = os.getpid()

    def close(self):
        with self._lock:
            process, self._process = self._process, None
            if process is not None and self._owner == os.getpid():
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=0.5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=0.5)
                for stream in (process.stdin, process.stdout):
                    if stream:
                        stream.close()

    def call(self, method, **args):
        with self._lock:
            try:
                if self._owner != os.getpid():
                    self._process = None
                    self._owner = os.getpid()
                if self._process is None or self._process.poll() is not None:
                    self.close()
                    node = self.node or shutil.which("node")
                    if not node:
                        raise SharedCoreError("Shared core requires Node.js 22 or later")
                    self._process = subprocess.Popen(
                        [node, str(Path(__file__).with_name("shared_core") / "worker.mjs")],
                        stdin=subprocess.PIPE,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL,
                        bufsize=0,
                    )
                    os.set_blocking(self._process.stdin.fileno(), False)
                    os.set_blocking(self._process.stdout.fileno(), False)
                request_id = uuid.uuid4().hex
                body = (
                    json.dumps(
                        {"id": request_id, "method": method, "args": args},
                        ensure_ascii=False,
                        allow_nan=False,
                    )
                    + "\n"
                ).encode()
                if len(body) > 16 * 1024 * 1024:
                    raise SharedCoreError("Shared core input exceeds local IPC limit")
                process = self._process
                deadline = time.monotonic() + self.timeout
                output, position = bytearray(), 0
                with selectors.DefaultSelector() as selector:
                    selector.register(process.stdin, selectors.EVENT_WRITE)
                    selector.register(process.stdout, selectors.EVENT_READ)
                    while time.monotonic() < deadline:
                        for key, mask in selector.select(max(0, deadline - time.monotonic())):
                            if mask & selectors.EVENT_WRITE:
                                try:
                                    position += os.write(key.fd, body[position:])
                                except BlockingIOError:
                                    continue
                                if position == len(body):
                                    selector.unregister(process.stdin)
                            if mask & selectors.EVENT_READ:
                                chunk = os.read(key.fd, 65536)
                                if not chunk:
                                    raise SharedCoreError("Shared core worker stopped")
                                output.extend(chunk)
                                if len(output) > 16 * 1024 * 1024:
                                    raise SharedCoreError(
                                        "Shared core output exceeds local IPC limit"
                                    )
                                if output.endswith(b"\n"):
                                    response = json.loads(output)
                                    if response.get("id") != request_id:
                                        raise SharedCoreError(
                                            "Shared core response identity mismatch"
                                        )
                                    if "error" in response:
                                        code = response["error"]
                                        raise SharedCoreError(
                                            code
                                            if code
                                            in {
                                                "context_limit",
                                                "candidate_limit",
                                                "contract_error",
                                            }
                                            else "Shared core error"
                                        )
                                    return response["result"]
                raise SharedCoreError("Shared core worker timed out")
            except SharedCoreError:
                self.close()
                raise
            except Exception:
                self.close()
                raise SharedCoreError("Shared core transport failed") from None


core = SharedCore()
atexit.register(core.close)

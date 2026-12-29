"""Run the actual TUI with the offline mock provider and a private PTY."""
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import shutil
import struct
import sqlite3
import subprocess
import tempfile
import termios
import time


def exercise(root):
    # Keep the offline fixture independent of the caller's Pi trust settings.
    for name in list(os.environ):
        if name.startswith("PI_") or name == "LMTP_CODING_AGENT_DIR":
            os.environ.pop(name)
    base = Path(__file__).resolve().parents[1]
    home = root / "home"
    project = root / "project"
    project.mkdir()
    (home / "agent").mkdir(parents=True)
    shutil.copy(base / "tests/models.json", home / "agent/models.json")
    models = json.loads((home / "agent/models.json").read_text())
    models["providers"]["mock"]["models"].append(dict(models["providers"]["mock"]["models"][0], id="review"))
    (home / "agent/models.json").write_text(json.dumps(models))
    (home / "config.json").write_text(json.dumps({"compaction": "pi", "subagents": {"roles": {"reviewer": {"model": "mock/review"}}}}))
    # Simulate another terminal holding Hindsight's startup lock, without a model download.
    stub = root / "python3"
    stub.write_text("#!/bin/sh\nexit 75\n")
    stub.chmod(0o700)
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 110, 0, 0))
    proc = subprocess.Popen(
        ["node", "--import", base / "tests/mock.js", base / "dist/src/cli.js", "--model", "mock/test"],
        cwd=project, stdin=slave, stdout=slave, stderr=slave,
        env=dict(os.environ, HOME=str(root), LMTP_HOME=str(home), TERM="xterm-256color", PATH=str(root) + ":" + os.environ["PATH"]),
    )
    os.close(slave)
    output = bytearray()

    def read(seconds):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            if select.select([master], [], [], 0.05)[0]:
                output.extend(os.read(master, 65536))

    def send(text):
        os.write(master, text.encode())
        read(0.25)

    def wait_for(check, timeout=20):
        deadline = time.monotonic() + timeout
        while not check():
            if time.monotonic() > deadline:
                raise AssertionError(bytes(output[-1000:]))
            read(0.1)

    def messages():
        log = home / "requests"
        if not log.exists():
            return []
        return [json.loads(line)["messages"][-1]["content"] for line in log.read_text().splitlines()]

    try:
        wait_for(lambda: b"AskUser" in output)
        send("/subagents")
        send("\r")
        wait_for(lambda: b"Defaults and role overrides" in output)
        send("\r")
        wait_for(lambda: b"Max agents" in output)
        send("\x1b")
        send("\x1b")
        send("ask-probe")
        send("\r")
        wait_for(lambda: len(messages()) >= 3)
        assert "independent work" in messages()[2]
        wait_for(lambda: "选择数据库".encode() in output)
        send("\x1b")
        send("/questions")
        send("\r")
        for key in ("\x1b[B", "\r", " ", "\x1b[B", " ", "\r", "ok", "\r", "\r"):
            send(key)
        wait_for(lambda: len(messages()) >= 4)
        answers = json.loads(messages()[3])["answers"]
        assert answers == [{"selected": ["Postgres"]}, {"selected": ["A", "B"]}, {"selected": [], "custom": "ok"}]
        send("/loop 10s loop-probe")
        send("\r")
        wait_for(lambda: "loop-1 run 2" in str(messages()))
        send("/loop cancel loop-1")
        send("\r")
        read(11)
        assert str(messages()).count("loop-probe") == 2
        subprocess.run(["node", "--input-type=module", "-e", """
            import { bundle } from './dist/src/pstack.js'
            import { mkdirSync, writeFileSync } from 'node:fs'
            const path = bundle + '/skills/poteto-mode'
            mkdirSync(path, {recursive:true})
            writeFileSync(path+'/SKILL.md','Offline operator fixture')
        """], cwd=base, env=dict(os.environ, LMTP_HOME=str(home)), check=True)
        send("/poteto-kanban")
        send("\r")
        wait_for(lambda: b"POTETO KANBAN" in output)
        for key in ("board-probe", "\r", "second line", "\x13", "\t"):
            send(key)
        wait_for(lambda: b"Board preference?" in output)
        for key in ("r", "board-answer", "\r", "\r", "\x1b"):
            send(key)
        wait_for(lambda: b"1 unread" in output and "Board verified delivery" in (home / "requests").read_text())
        send("/poteto-kanban")
        send("\r")
        send("\t")
        wait_for(lambda: b"Board verified delivery" in output)
        send("\x1b")
        for key in ("/poteto-kanban", "\r", "board-failure", "\x13", "\t"):
            send(key)
        wait_for(lambda: b"Assistance" in output)
        send("\x1b[A")  # A new arrival preserves the current row. Select the newest message.
        send("\r")
        wait_for(lambda: b"mock/review failed" in output and b"review endpoint offline" in output)
        assert b"No automatic model switch" in output
        send("\x1b")
        send("\x1b")
        wait_for(lambda: b"1 failed" in output)
        records = [json.loads(line) for line in (home / "requests").read_text().splitlines()]
        workers = [r for r in records if "send_message" in r["names"] and "spawn_agent" not in r["names"]]
        assert [r["model"] for r in workers] == ["test", "test", "review"]
        db = next((home / "kanban").glob("*/kanban.sqlite"))
        with sqlite3.connect(db) as conn:
            rows = [json.loads(r[0]) for r in conn.execute("SELECT meta FROM events WHERE meta IS NOT NULL")]
            assert any(e.get("agent") == "agent-1" and e["kind"] == "assistant" for e in rows), rows
            assert any(e.get("tool") == "spawn_agent" and e["kind"] == "result" for e in rows), rows
            jobs = [json.loads(r[0]) for r in conn.execute("SELECT data FROM jobs")]
            assert len(set(j["sessionId"] for j in jobs)) == 2
            for j in jobs:
                public = list((home / "agent/sessions").glob("**/*" + j["sessionId"] + ".jsonl"))
                assert len(public) == 1 and "lmtp-kanban" in public[0].read_text()
        assert not list(project.iterdir())
        subprocess.run(["git", "init", "-q", "-b", "main"], cwd=project, check=True)
        (home / "hindsight").mkdir(exist_ok=True)
        (home / "hindsight/config.json").write_text(json.dumps({
            "llm": {"provider": "pi", "model": "mock/test"},
            "embeddings": {"provider": "local"}, "reranker": {"provider": "local"},
        }))
        blobs = home / "hindsight/models/hub/models--fixture--demo/blobs"
        blobs.mkdir(parents=True)
        (blobs / "model.incomplete").write_bytes(bytes(1024 * 1024))
        send("/memory")
        send("\r")
        wait_for(lambda: b"Loading repository memory" in output and b"1.0 MiB downloaded" in output)
        send("\x1b")
        wait_for(lambda: b"Stopped waiting for memory" in output)
        send("/lmtp-settings")
        send("\r")
        for key in ["\x1b[B"] * 3 + ["\r", "\r"]:
            send(key)
        wait_for(lambda: b"Connecting to Hindsight" in output)
        send("\x1b")
        for key in ["\x1b[B", "\x1b[B", "\r"]:
            send(key)
        wait_for(lambda: b"starting or busy" in output and b"Back" in output, timeout=5)
        print("Verified Kanban delivery, questions, loops, subagents, memory startup progress, cancellation and Settings status")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        os.close(master)


with tempfile.TemporaryDirectory(prefix="lmtp-pty-") as folder:
    exercise(Path(folder))

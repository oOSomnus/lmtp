"""Run the actual TUI with the offline mock provider and a private PTY."""
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import shutil
import struct
import subprocess
import tempfile
import termios
import time


def exercise(root):
    base = Path(__file__).resolve().parents[1]
    home = root / "home"
    project = root / "project"
    project.mkdir()
    (home / "agent").mkdir(parents=True)
    shutil.copy(base / "tests/models.json", home / "agent/models.json")
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 110, 0, 0))
    proc = subprocess.Popen(
        ["node", "--import", base / "tests/mock.js", base / "dist/src/cli.js", "--model", "mock/test"],
        cwd=project, stdin=slave, stdout=slave, stderr=slave,
        env=dict(os.environ, HOME=str(root), LMTP_HOME=str(home), TERM="xterm-256color"),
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
        send("ask-probe")
        send("\r")
        wait_for(lambda: len(messages()) >= 3)
        assert "independent work" in messages()[2]
        assert "选择数据库".encode() in output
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
        assert not list(project.iterdir())
        print("Verified questions, async work, real loop ticks, cancellation and empty project")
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

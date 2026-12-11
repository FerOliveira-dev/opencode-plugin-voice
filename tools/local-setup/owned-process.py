"""Run a worker with a watchdog that outlives an abrupt service shutdown."""
import json
import os
import signal
import subprocess
import sys
import time


def identity(pid):
    return subprocess.check_output(["/bin/ps", "-p", str(pid), "-o", "lstart="], text=True).strip()


owners = json.loads(sys.argv[1])
command = sys.argv[2:]
worker = os.getpid()
birth = identity(worker)
if os.fork() == 0:
    # The watchdog must not keep the worker's pipes open after it exits.
    null = os.open(os.devnull, os.O_RDWR)
    for descriptor in (0, 1, 2):
        os.dup2(null, descriptor)
    while True:
        try:
            if identity(worker) != birth:
                os._exit(0)
            if any(identity(pid) != started for pid, started in owners):
                os.kill(worker, signal.SIGKILL)
                os._exit(0)
        except (OSError, subprocess.SubprocessError):
            try:
                if identity(worker) == birth:
                    os.kill(worker, signal.SIGKILL)
            except (OSError, subprocess.SubprocessError):
                pass
            os._exit(0)
        time.sleep(1)
try:
    os.execvp(command[0], command)
except OSError:
    print("VOICE_ERROR: Não foi possível iniciar o processo local.", file=sys.stderr, flush=True)
    sys.exit(1)

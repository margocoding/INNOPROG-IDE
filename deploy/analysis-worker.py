"""Supervise the systemd unit's fixed argv without reading the LSP stream."""
import select
import subprocess
import sys
import time


def supervise(command):
    poll = select.poll()
    poll.register(0, select.POLLRDHUP)
    started = time.monotonic()
    process = subprocess.Popen(command)
    while process.poll() is None:
        if poll.poll(250):
            # Docker attach does not propagate EOF to a JVM reliably. Returning
            # lets systemd stop the remaining process and run ExecStopPost.
            return 0
    # The language-server image runs timeout -k 3 3600. Only its scheduled
    # expiry is normal, not an earlier exit with the same status.
    if process.returncode == 124 and time.monotonic() - started >= 3600:
        return 0
    return process.returncode


if __name__ == "__main__":
    sys.exit(supervise(sys.argv[1:]))

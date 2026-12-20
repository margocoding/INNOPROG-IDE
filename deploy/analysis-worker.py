"""Supervise the systemd unit's fixed argv without reading the LSP stream."""
import select
import subprocess
import sys


def supervise(command):
    poll = select.poll()
    poll.register(0, select.POLLRDHUP)
    process = subprocess.Popen(command)
    while process.poll() is None:
        if poll.poll(250):
            # Docker attach does not propagate EOF to a JVM reliably. Returning
            # lets systemd stop the remaining process and run ExecStopPost.
            return 0
    return process.returncode


if __name__ == "__main__":
    sys.exit(supervise(sys.argv[1:]))

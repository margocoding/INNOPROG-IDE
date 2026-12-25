import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class WorkerInstallTest(unittest.TestCase):
    def run_script(self, *args, dirty="", inactive=""):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("id", "git", "sudo", "cmp", "docker"):
                tool = root / name
                tool.write_text("""#!/bin/bash
echo "${0##*/} $*" >> "$LOG"
case "${0##*/} $*" in
    "git rev-parse HEAD") echo revision ;;
    "git status --porcelain") echo "$DIRTY" ;;
    "sudo -n systemctl is-active --quiet $INACTIVE") exit 3 ;;
esac
""")
                tool.chmod(0o755)
            script = Path(__file__).with_name("install-analysis.sh")
            result = subprocess.run(["bash", script, *args], env={
                "PATH": tmp + os.pathsep + os.environ["PATH"],
                "LOG": str(root / "log"), "DIRTY": dirty, "INACTIVE": inactive,
            })
            return result.returncode, (root / "log").read_text().splitlines()

    def test_worker_only(self):
        code, calls = self.run_script("revision", "--worker-only")
        self.assertEqual(code, 0)
        self.assertEqual(calls[3:], [
            "sudo -n systemctl is-active --quiet ide-analysis.service",
            "sudo -n systemctl is-active --quiet ide-cpp.socket",
            "sudo -n systemctl is-active --quiet ide-java.socket",
            "sudo -n install -o root -g root -m 644 deploy/analysis-worker.py /usr/local/lib/innoprog-ide-worker.py",
            "cmp deploy/analysis-worker.py /usr/local/lib/innoprog-ide-worker.py",
        ])

    def test_refuses_unverified_or_inactive_target(self):
        for args, env in [
            (["wrong", "--worker-only"], {}),
            (["revision", "--worker-only"], {"dirty": "M README.md"}),
            (["revision", "--worker-only"], {"inactive": "ide-java.socket"}),
            (["revision", "--unknown"], {}),
        ]:
            code, calls = self.run_script(*args, **env)
            self.assertNotEqual(code, 0)
            self.assertFalse(any("install " in call for call in calls))

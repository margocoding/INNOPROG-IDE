import importlib.util
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location(
    "analysis_worker", Path(__file__).with_name("analysis-worker.py")
)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class WorkerExitTests(unittest.TestCase):
    def run_worker(self, code, elapsed):
        process = Mock(returncode=code)
        process.poll.side_effect = [None, code]
        with patch.object(worker.subprocess, "Popen", return_value=process), \
             patch.object(worker.select, "poll") as poll, \
             patch.object(worker.select, "POLLRDHUP", 8192, create=True), \
             patch("time.monotonic", side_effect=[100, 100 + elapsed]):
            poll.return_value.poll.return_value = []
            return worker.supervise(["docker", "run"])

    def test_normal_session_expiry(self):
        self.assertEqual(self.run_worker(124, 3600), 0)
        self.assertEqual(self.run_worker(124, 3601), 0)

    def test_unexpected_exits_are_preserved(self):
        self.assertEqual(self.run_worker(124, 3599), 124)
        for code in (0, 1, 125, 137):
            self.assertEqual(self.run_worker(code, 3601), code)

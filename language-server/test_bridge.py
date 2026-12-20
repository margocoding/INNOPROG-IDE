import unittest

from bridge import FILES, ROOT, validate


class ProtocolTest(unittest.TestCase):
    def test_fixed_workspace(self):
        message = validate({"method": "initialize", "params": {
            "rootUri": "file:///elsewhere", "capabilities": {},
            "initializationOptions": {"settings": {"other": True}},
        }}, "/analysis/java", True)
        params = message["params"]
        self.assertEqual(params["rootUri"], ROOT)
        self.assertNotIn("other", params["initializationOptions"]["settings"])

    def test_single_document(self):
        for path, name in FILES.items():
            message = {"method": "textDocument/completion", "params": {
                "textDocument": {"uri": ROOT + "/" + name}
            }}
            self.assertEqual(validate(message, path, False), message)
            message["params"]["textDocument"]["uri"] = ROOT + "/another"
            with self.assertRaises(ValueError):
                validate(message, path, False)

    def test_protocol_rejects_unexpected_operations(self):
        for method in ["initialize", "workspace/executeCommand", "shutdown"]:
            with self.assertRaises(ValueError):
                validate({"method": method}, "/analysis/cpp", False)
        with self.assertRaises(ValueError):
            validate({"method": "initialized"}, "/analysis/java", True)


class SessionTest(unittest.TestCase):
    def test_one_time_same_origin_ticket(self):
        from types import SimpleNamespace
        from bridge import handshake

        ws = SimpleNamespace(respond=lambda status, body: SimpleNamespace(
            status=status, body=body, headers={}))
        request = SimpleNamespace(path="/analysis/session", headers={})
        self.assertEqual(handshake(ws, request).status, 403)
        request.headers = {"Sec-Fetch-Site": "same-origin", "X-IDE-Analysis": "1"}
        ticket = handshake(ws, request)
        self.assertEqual(ticket.status, 200)
        request.path = "/analysis/java"
        request.headers = {"Sec-WebSocket-Protocol": ticket.body}
        self.assertIsNone(handshake(ws, request))
        self.assertEqual(handshake(ws, request).status, 403)

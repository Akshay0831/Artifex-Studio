import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from comfy_sdk import Comfy


class ProxyHandler(BaseHTTPRequestHandler):
    request_body = None
    idempotency_key = None

    def do_POST(self):
        if self.path != "/api/v2/jobs":
            self.send_error(404)
            return

        length = int(self.headers.get("Content-Length", "0"))
        type(self).request_body = json.loads(self.rfile.read(length))
        type(self).idempotency_key = self.headers.get("Idempotency-Key")

        response = {
            "id": "job-local-proxy",
            "status": "queued",
            "created_at": "2026-12-17T12:00:00Z",
            "started_at": None,
            "completed_at": None,
            "expires_at": "2026-12-18T12:00:00Z",
            "queue_position": 0,
            "progress": None,
            "outputs": [],
            "error": None,
            "urls": {
                "self": "/api/v2/jobs/job-local-proxy",
                "events": "/api/v2/jobs/job-local-proxy/events",
                "cancel": "/api/v2/jobs/job-local-proxy/cancel",
            },
        }
        payload = json.dumps(response).encode("utf-8")
        self.send_response(201)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, _format, *_args):
        pass


def test_comfy_sdk_submits_api_v2_workflow_to_local_proxy(monkeypatch):
    server = ThreadingHTTPServer(("127.0.0.1", 0), ProxyHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        host, port = server.server_address
        monkeypatch.setenv("COMFY_BASE_URL", f"http://{host}:{port}")
        monkeypatch.delenv("COMFY_API_KEY", raising=False)

        client = Comfy()
        workflow = client.workflows.from_json(
            {
                "1": {
                    "inputs": {"prompt": "exact slot"},
                    "class_type": "CLIPTextEncode",
                }
            }
        )

        job = client.submit(workflow)

        assert job.id == "job-local-proxy"
        assert ProxyHandler.request_body == {
            "workflow": workflow.json,
        }
        assert ProxyHandler.idempotency_key
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)

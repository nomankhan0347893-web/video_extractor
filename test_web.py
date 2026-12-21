import json
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

from starlette.testclient import TestClient
import app


class WebsiteTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app.app, headers={"X-ReelNote": "1"})

    def test_invalid_source(self):
        for url in ("file:///secret", "https://youtube.com.invalid/watch?v=12345678901"):
            response = self.client.post("/api/analyze", data={"url": url, "language": "english"})
            self.assertEqual(response.status_code, 400)

    def test_link(self):
        self.assertEqual(app.youtube_url("youtu.be/12345678901?t=3"),
                         "https://www.youtube.com/watch?v=12345678901")

    def test_upload(self):
        paths = []

        def sample(source, language, directory):
            paths.append(Path(source))
            self.assertEqual(paths[0].read_bytes(), b"sample")
            yield app.event(stage="Processing")
            yield app.event(result={"transcript": "hello"})

        with patch.object(app, "pipeline", sample):
            response = self.client.post("/api/analyze", data={"language": "english"},
                                        files={"file": ("example.mp4", b"sample")})
        stages = [json.loads(line) for line in response.iter_lines()]
        self.assertEqual(stages[1]["result"]["transcript"], "hello")
        self.assertFalse(paths[0].exists())

    def test_chat(self):
        chain = Mock()
        chain.invoke.return_value = "hello"
        with patch.dict(app.sessions, {"demo": chain}):
            response = self.client.post("/api/ask", json={"token": "demo", "question": "What?"})
            self.assertEqual(response.json()["answer"], "hello")
            self.assertEqual(self.client.post("/api/ask", json={"token": "other"}).status_code, 410)

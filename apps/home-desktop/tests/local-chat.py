"""Run an installed Home against a disposable Ollama-compatible fixture."""
import argparse
import json
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

MODEL = 'crux-local-fixture:1'


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path != self.server.discovery:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        models = {'data': [{'id': MODEL}]} if self.server.lmstudio else {'models': [{'name': MODEL}]}
        self.wfile.write(json.dumps(models).encode())

    def do_POST(self):
        size = int(self.headers.get('Content-Length', 0))
        if self.path != '/v1/chat/completions' or not 0 < size < 4096:
            return self.send_error(400)
        packet = json.loads(self.rfile.read(size))
        previous = self.server.turns
        question = 'Where?' if previous else 'Which flower?'
        expected = previous + [{'role': 'user', 'content': question}]
        if packet.get('model') != MODEL or packet.get('stream') is not True:
            return self.send_error(400)
        messages = packet.get('messages', [])[1:]
        if self.server.review and len(previous) == 4:
            # Only one explicitly approved filename per request. No chat turns,
            # source paths, photo bytes or existing tags belong here.
            if (not self.server.names or len(messages) != 1 or messages[0].get('role') != 'user' or
                    json.loads(messages[0]['content']) != {'filename': self.server.names[0], 'tags': []}):
                return self.send_error(400)
            self.server.names.pop(0)
            fragments = ['["moon",', '"night"]']
        else:
            if messages != expected:
                return self.send_error(400)
            fragments = ['By the ', 'pond.'] if previous else ['A blue ', 'iris.']
            self.server.turns = expected + [{'role': 'assistant', 'content': ''.join(fragments)}]
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        for part in fragments:
            event = {'choices': [{'delta': {'content': part}}]}
            self.wfile.write(('data: ' + json.dumps(event) + '\n\n').encode())
            time.sleep(0.15)
        self.wfile.write(b'data: [DONE]\n\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('executable')
    parser.add_argument('--reduce-motion', action='store_true')
    parser.add_argument('--lmstudio', action='store_true')
    parser.add_argument('--screenshots', action='store_true')
    parser.add_argument('--review-import', action='store_true')
    parser.add_argument('--review-pages', action='store_true')
    args = parser.parse_args()
    if args.review_pages:
        args.review_import = True
    command = [args.executable, '--check-home-navigation', '--check-local-chat', '--silent']
    if args.review_import:
        command.append('--check-import-tags')
    if args.review_pages:
        command.append('--check-import-pages')
    if args.lmstudio:
        command.append('--check-lmstudio')
    if args.reduce_motion:
        command.append('--reduce-motion')
    if args.screenshots:
        command.append('--screenshots')
    # Bind before launching. If the port is in use, never touch its owner.
    HTTPServer.allow_reuse_address = False
    with HTTPServer(('127.0.0.1', 1234 if args.lmstudio else 11434), Fixture) as server:
        server.lmstudio = args.lmstudio
        server.discovery = '/v1/models' if args.lmstudio else '/api/tags'
        server.turns = []
        server.names = [f'Fern-{i}.png' for i in range(1, 9)] if args.review_pages else []
        if args.review_import:
            server.names.append('Moonrise.png')
        server.review = args.review_import
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            subprocess.run(command, check=True, timeout=90)
            if len(server.turns) != 4:
                raise RuntimeError('Expected exactly two chat turns')
            if server.names:
                raise RuntimeError('Unexpected number of filename requests')
        finally:
            server.shutdown()

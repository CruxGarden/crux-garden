"""Run an installed Home against a disposable Ollama-compatible fixture."""
import argparse
import json
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

MODEL = 'crux-local-fixture:1'
BRIEF = '''## A home for the things you make

Imagine finding a photo of your grandfather’s greenhouse. Beside it is his sketch of the irrigation system. A note from your sister explains why the tomatoes always grew better on the left.

## Bring the originals home

The photos, drawings and notes live in your Library as files you can keep. A copy stays on your computer when you disconnect the service it came from.

## Follow a connection

Tag the photo and sketch with the same word. Atlas brings them together without moving either file. A folder tells you where you put something. A connection tells you why it mattered.

## Make something together

Ask Gyro to turn the story into a short presentation for your family. Review the answer and save an editable PowerPoint in the same Library. Years from now, the next person can add a slide.'''


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path != self.server.discovery:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        # The real model is below the fold. Only that exact choice may chat.
        ids = [f'other-fixture:{i}' for i in range(8)] + [MODEL]
        models = ({'data': [{'id': item} for item in ids]} if self.server.lmstudio
                  else {'models': [{'name': item} for item in ids]})
        self.wfile.write(json.dumps(models).encode())

    def do_POST(self):
        self.server.attempts += 1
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
        if self.server.actions and len(previous) == 4:
            if self.server.plans or messages != [{'role': 'user', 'content': 'Could you put Iris inside Pond for me?'}]:
                return self.send_error(400)
            self.server.plans += 1
            fragments = ['{"action":"move","name":"Iris",', '"value":"Pond"}']
        elif self.server.documents:
            if previous or messages != [{'role': 'user', 'content': 'Crux Garden'}]:
                return self.send_error(400)
            fragments = [BRIEF[:180], BRIEF[180:]]
            self.server.turns = messages + [{'role': 'assistant', 'content': BRIEF}]
        elif self.server.review and len(previous) == 4:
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
    parser.add_argument('--actions', action='store_true', help='Review local Gyro changes and open Atlas')
    parser.add_argument('--image-check', action='store_true',
                        help='Allow extra time for the isolated device action test under emulation')
    parser.add_argument('--review-import', action='store_true')
    parser.add_argument('--review-pages', action='store_true')
    parser.add_argument('--review-stopped', action='store_true', help='Stop after a missing original and review the verified copies')
    parser.add_argument('--reply-files', action='store_true',
                        help='Export a sample answer to PDF and PowerPoint in the working directory')
    args = parser.parse_args()
    if args.image_check and not (args.lmstudio and args.actions):
        parser.error('The image check requires --lmstudio --actions')
    if args.review_stopped:
        args.review_import = True
    if args.actions and (args.review_import or args.review_pages or args.reply_files):
        parser.error('Run action checks separately from export and import checks')
    if args.reply_files and (args.review_import or args.review_pages):
        parser.error('Run the reply export separately from transfer review')
    if args.review_pages:
        args.review_import = True
    command = [args.executable, '--check-home-navigation', '--check-local-chat', '--silent']
    if args.actions:
        command.append('--check-gyro-actions')
    if args.reply_files:
        command.append('--check-reply-files')
    if args.review_import:
        command.append('--check-import-tags')
    if args.review_pages:
        command.append('--check-import-pages')
    if args.review_stopped:
        command.append('--check-stopped-import')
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
        server.documents = args.reply_files
        server.actions = args.actions
        server.plans = 0
        server.attempts = 0
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            subprocess.run(command, check=True, timeout=450 if args.image_check else 90)
            if len(server.turns) != (2 if args.reply_files else 4):
                raise RuntimeError('Unexpected number of chat turns')
            if server.plans != int(args.actions):
                raise RuntimeError('Unexpected number of local planning requests')
            # Count rejected requests too. File previews, changes of access,
            # private navigation and recovery must not reach the model.
            if not args.review_import and not args.reply_files and server.attempts != 2 + int(args.actions):
                raise RuntimeError('Unexpected provider request during a local Files operation')
            if server.names:
                raise RuntimeError('Unexpected number of filename requests')
        finally:
            server.shutdown()

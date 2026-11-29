"""Runs the built PremovedTactics locally, without Node.

    python serve.py            then open http://localhost:4300

Serves dist/premoved-tactics-frontend/browser (made by `npm run build`, or the copy shipped in this
folder) and the puzzle files from public/puzzle-data (made by `npm run puzzles`). Every other path
returns index.html, so the app's own routes (/puzzles, /history, /settings) load on refresh.
"""

import http.server
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, 'dist', 'premoved-tactics-frontend', 'browser')
DATA = os.path.join(HERE, 'public', 'puzzle-data')
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 4300


class Handler(http.server.SimpleHTTPRequestHandler):
	def __init__(self, *args, **kwargs):
		super().__init__(*args, directory=APP, **kwargs)

	def log_message(self, *args):
		pass

	def translate_path(self, path):
		clean = path.split('?', 1)[0].split('#', 1)[0]
		if clean.startswith('/puzzle-data/'):
			target = os.path.normpath(os.path.join(DATA, clean[len('/puzzle-data/'):]))
			if target.startswith(DATA):
				return target
		return super().translate_path(path)

	def send_head(self):
		if not os.path.exists(self.translate_path(self.path)):
			self.path = '/index.html'
		return super().send_head()


if __name__ == '__main__':
	if not os.path.isdir(APP):
		sys.exit('No build found: run `npm run build` first.')
	if not os.path.isfile(os.path.join(DATA, 'index.json')):
		print('No puzzle files yet: run `npm run puzzles` (or tools/build_puzzle_data.py) first.')
	print(f'PremovedTactics on http://localhost:{PORT}  (Ctrl+C to stop)')
	http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()

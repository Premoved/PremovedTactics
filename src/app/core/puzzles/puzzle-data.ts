/** Where tools/build_puzzle_data.py's files are served from. */
const ROOT = 'puzzle-data';

/** The URL of a puzzle file: "index", or "<length>/<band>/<chunk>". */
export function puzzleDataUrl(path: string): string {
	const base = document.baseURI;
	return `${base.endsWith('/') ? base : `${base}/`}${ROOT}/${path}.json`;
}

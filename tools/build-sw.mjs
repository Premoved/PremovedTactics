#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { access, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Writes the build's version and file list into the service worker (public/sw.js), so the installed app
// keeps exactly this build and an update to the site reaches it. Runs after the build (postbuild).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');

// Not kept with the app: the puzzles (saved by the app within its limit), the engine (saved by the app),
// the weekly ladder (needs a connection), and files only the server or crawlers read.
const SKIP = [
	/^puzzle-data\//,
	/^ladder-data\//,
	/^engine\//,
	/^licenses\//,
	/^_headers$/,
	/^_redirects$/,
	/^sw\.js$/,
	/^robots\.txt$/,
	/^sitemap\.xml$/,
	/^social-banner\.png$/,
	/^index\.html$/,
	/^3rdpartylicenses\.txt$/,
];

async function newestBrowserDir() {
	let newest = null;
	for (const project of await readdir(DIST, { withFileTypes: true })) {
		if (!project.isDirectory()) continue;
		const browser = join(DIST, project.name, 'browser');
		try {
			await access(browser);
			const { mtimeMs } = await stat(browser);
			if (newest === null || mtimeMs > newest.mtimeMs) newest = { browser, mtimeMs };
		} catch {
			// Not an application build output.
		}
	}
	return newest?.browser ?? null;
}

async function walk(dir, base = dir) {
	const out = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...(await walk(full, base)));
		else out.push(relative(base, full).split('\\').join('/'));
	}
	return out;
}

async function main() {
	const browser = await newestBrowserDir();
	if (!browser) {
		console.warn('build-sw: no dist/<project>/browser found; run a build first.');
		return;
	}
	const files = (await walk(browser)).filter((file) => !SKIP.some((pattern) => pattern.test(file))).sort();
	const hash = createHash('sha256');
	for (const file of files) hash.update(file).update(await readFile(join(browser, file)));
	// The page itself is kept as "/" (the site serves index.html there).
	hash.update(await readFile(join(browser, 'index.html')));
	const version = hash.digest('hex').slice(0, 12);

	const target = join(browser, 'sw.js');
	const source = await readFile(target, 'utf8');
	const list = JSON.stringify(['/', ...files.map((file) => `/${file}`)]);
	const written = source.replace("const VERSION = 'dev';", `const VERSION = '${version}';`).replace('const FILES = [];', `const FILES = ${list};`);
	if (written === source) throw new Error('sw.js has no VERSION/FILES placeholders');
	await writeFile(target, written);
	console.log(`build-sw: sw.js version ${version}, ${files.length + 1} files kept with the app.`);
}

await main().catch((error) => {
	console.error(`build-sw: ${error instanceof Error ? error.message : error}`);
	process.exitCode = 1;
});

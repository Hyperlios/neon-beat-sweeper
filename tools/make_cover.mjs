// Renders tools/cover.html to itch-cover.png (630x500). Drawn at 2x, then reduced with Pillow for clean edges.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rm, writeFile } from 'node:fs/promises';
import { serve, launch } from '../tests/browser.mjs';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname), big = join(tmpdir(), `nbs-cover-${process.pid}.png`);
const server = await serve(root), chrome = await launch();
const page = await chrome.page({ width: 630, height: 500, scale: 2 });
await page.goto(`${server.url}tools/cover.html`);
await writeFile(big, await page.shot());
await chrome.close();
execFileSync('/usr/bin/python3', ['-c', 'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGB").resize((630, 500), Image.LANCZOS).save(sys.argv[2], optimize=True)', big, join(root, 'itch-cover.png')]);
await rm(big);
if (page.problems.length) { console.error(page.problems); process.exit(1); }
console.log('itch-cover.png');
process.exit(0);

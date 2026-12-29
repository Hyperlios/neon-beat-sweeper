// Render the same vector scene, board and embedded fonts used in the game.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { serve, launch } from '../tests/browser.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await serve(root), chrome = await launch();
try {
  const page = await chrome.page({ width: 630, height: 500, scale: 1 });
  await page.goto(server.url + 'tools/cover.html');
  await page.until(() => document.body.dataset.ready === 'true');
  const png = await page.shot();
  if (page.problems.length || page.external.length) throw new Error([...page.problems, ...page.external].join('\n'));
  if (png.readUInt32BE(16) !== 630 || png.readUInt32BE(20) !== 500) throw new Error('Unexpected dimensions');
  await writeFile(join(root, 'itch-cover.png'), png);
  console.log('itch-cover.png · 630×500 ·', png.length, 'bytes');
} finally {
  await chrome.close(); server.close();
}

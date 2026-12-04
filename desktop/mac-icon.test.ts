import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';

const repo = path.resolve(__dirname, '..');

/** The image stored under one ICNS entry type. `ic10` is the 1024px PNG. */
function icnsImage(file: Buffer, type: string): Buffer {
  for (let offset = 8; offset + 8 <= file.length;) {
    const length = file.readUInt32BE(offset + 4);
    if (file.toString('latin1', offset, offset + 4) === type) return file.subarray(offset + 8, offset + length);
    offset += length;
  }
  throw new Error(`icon.icns has no ${type} image`);
}

it('draws the Mac icon on Apple\'s icon grid, so it matches its neighbors in the Dock', async () => {
  const icns = fs.readFileSync(path.join(repo, 'assets/brand/icons/icon.icns'));
  const { data, info } = await sharp(icnsImage(icns, 'ic10')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height, info.channels]).toEqual([1024, 1024, 4]);
  const alpha = (x: number, y: number) => data[(y * 1024 + x) * 4 + 3];

  // The solid tile is 824px square, 100px in from every edge.
  const tile = { left: 1024, top: 1024, right: -1, bottom: -1 };
  for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) {
    if (alpha(x, y) < 250) continue;
    tile.left = Math.min(tile.left, x); tile.right = Math.max(tile.right, x);
    tile.top = Math.min(tile.top, y); tile.bottom = Math.max(tile.bottom, y);
  }
  expect(tile).toEqual({ left: 100, top: 100, right: 923, bottom: 923 });

  // Outside it there is only a faint shadow, falling below the tile, and the canvas edge stays clear.
  expect(alpha(512, 930)).toBeGreaterThan(alpha(512, 93));
  expect(Math.max(alpha(512, 930), alpha(930, 512), alpha(512, 93))).toBeLessThan(90);
  for (let i = 0; i < 1024; i++) expect([alpha(i, 0), alpha(i, 1023), alpha(0, i), alpha(1023, i)]).toEqual([0, 0, 0, 0]);

  // Corners are superellipses, so a corner pixel is clear but the tile reaches its edges well before the corner.
  expect(alpha(102, 102)).toBe(0);
  expect(alpha(100, 400)).toBeGreaterThan(250);
});

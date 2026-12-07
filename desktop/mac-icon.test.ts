import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { MAC_ICON_CATALOG, MAC_ICON_ICNS, MAC_ICON_MINIMUM_MACOS, MAC_ICON_SOURCE, MAC_ICON_STAMP, macIconSourceHash } from '../scripts/compile-mac-icon.mjs';
import { MAC_MINIMUM_SYSTEM_VERSION } from './package-files.mjs';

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

it('compiles the Mac icon from the current Ri.icon', () => {
  const stamp = fs.existsSync(path.join(repo, MAC_ICON_STAMP)) ? fs.readFileSync(path.join(repo, MAC_ICON_STAMP), 'utf8').trim() : 'missing';
  expect(stamp, `${MAC_ICON_SOURCE} changed since the Mac icon was compiled. Push the branch and the Mac icon workflow compiles it, or run pnpm icon:mac with Xcode 26 or later.`)
    .toBe(macIconSourceHash(repo));
  // An asset catalog (macOS reads the icon from it) starts with the BOM store signature.
  expect(fs.readFileSync(path.join(repo, MAC_ICON_CATALOG)).subarray(0, 8).toString('latin1')).toBe('BOMStore');
});

it('compiles for the oldest macOS Ri runs on, so older Macs get every icon size', () => {
  expect(MAC_ICON_MINIMUM_MACOS).toBe(MAC_MINIMUM_SYSTEM_VERSION);
});

it('names only assets that Ri.icon holds', () => {
  const document = JSON.parse(fs.readFileSync(path.join(repo, MAC_ICON_SOURCE, 'icon.json'), 'utf8')) as { groups: Array<{ layers: Array<{ 'image-name': string }> }> };
  for (const layer of document.groups.flatMap(group => group.layers)) {
    expect(fs.existsSync(path.join(repo, MAC_ICON_SOURCE, 'Assets', layer['image-name'])), layer['image-name']).toBe(true);
  }
});

// macOS 11 and later read the icon from Assets.car, which holds every size up to 1024px.
// icon.icns is the last fallback, and actool fills it up to 256px (ic13).
it('draws the fallback icon on Apple\'s icon grid, so it matches its neighbors in the Dock', async () => {
  const icns = fs.readFileSync(path.join(repo, MAC_ICON_ICNS));
  const { data, info } = await sharp(icnsImage(icns, 'ic13')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height, info.channels]).toEqual([256, 256, 4]);
  const alpha = (x: number, y: number) => data[(y * 256 + x) * 4 + 3];

  // Apple's grid puts an 824px tile 100px in from each edge of 1024px, so 206px at 25px here.
  // The edge is where the tile turns half opaque, since its glass rim fades in over a pixel
  // or two. Only a faint shadow reaches past it.
  const tile = { left: 256, top: 256, right: -1, bottom: -1 };
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    if (alpha(x, y) < 128) continue;
    tile.left = Math.min(tile.left, x); tile.right = Math.max(tile.right, x);
    tile.top = Math.min(tile.top, y); tile.bottom = Math.max(tile.bottom, y);
  }
  expect(tile).toEqual({ left: 25, top: 25, right: 230, bottom: 230 });
  for (let i = 0; i < 256; i++) expect([alpha(i, 0), alpha(i, 255), alpha(0, i), alpha(255, i)]).toEqual([0, 0, 0, 0]);
});

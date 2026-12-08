import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ARCHES, checkDebs, compareVersions, debsFromDownloads, INSTALL_SCRIPT, parseSrcinfo, plan, renderPkgbuild, stableVersion } from './aur-package.mjs';

const RELEASES = 'https://github.com/dynamismlabs/ri/releases/download';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const deb = (version: string, listed: string, name: string, body = name) =>
  ({ platform: 'linux', arch: listed, kind: 'deb', name, url: `${RELEASES}/v${version}/${name}`, sha256: sha(body), size: body.length });
// The shape release-downloads.mjs writes, with the files around the debs that must be ignored.
const downloads = (version: string) => ({
  format: 1, version, files: [
    { platform: 'mac', arch: 'arm64', kind: 'dmg', name: `Ri-${version}-arm64.dmg`, url: `${RELEASES}/v${version}/Ri-${version}-arm64.dmg`, sha256: sha('dmg') },
    { platform: 'linux', arch: 'arm64', kind: 'appimage', name: `Ri-${version}-arm64.AppImage`, url: `${RELEASES}/v${version}/Ri-${version}-arm64.AppImage`, sha256: sha('appimage') },
    deb(version, 'arm64', `ri-desktop_${version}_arm64.deb`),
    deb(version, 'x64', `ri-desktop_${version}_amd64.deb`),
  ],
});
const feedEntry = (release: object) => ({ keyid: 'k', payload: Buffer.from(JSON.stringify(release)).toString('base64'), signature: 's' });

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-aur-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('versions', () => {
  it('orders x.y.z by number, not text', () => {
    expect(compareVersions('0.1.10', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersions('0.2.0', '0.10.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });
  it('refuses anything that is not a release version', () => {
    expect(() => compareVersions('0.1.2-beta', '0.1.2')).toThrow('Not a release version');
  });
  it('reads the stable version from the feed entry and refuses another channel or a withdrawn one', () => {
    expect(stableVersion(feedEntry({ channel: 'stable', platform: 'linux', version: '0.1.2', withdrawn: false }))).toBe('0.1.2');
    expect(() => stableVersion(feedEntry({ channel: 'latest', platform: 'linux', version: '0.1.5' }))).toThrow('Not the stable');
    expect(() => stableVersion(feedEntry({ channel: 'stable', platform: 'linux', version: '0.1.2', withdrawn: true }))).toThrow('withdrawn');
  });
});

describe('the debs', () => {
  it('takes one deb for each architecture from the downloads list', () => {
    expect(debsFromDownloads(downloads('0.1.2'), '0.1.2')).toEqual([
      { arch: 'x86_64', deb: 'amd64', name: 'ri-desktop_0.1.2_amd64.deb', sha256: sha('ri-desktop_0.1.2_amd64.deb') },
      { arch: 'aarch64', deb: 'arm64', name: 'ri-desktop_0.1.2_arm64.deb', sha256: sha('ri-desktop_0.1.2_arm64.deb') },
    ]);
  });
  it('refuses a list for another version, a missing architecture, or a deb from elsewhere', () => {
    expect(() => debsFromDownloads(downloads('0.1.2'), '0.1.3')).toThrow('not 0.1.3');
    const missing = downloads('0.1.2');
    missing.files = missing.files.filter(f => f.arch !== 'x64');
    expect(() => debsFromDownloads(missing, '0.1.2')).toThrow('no x64 deb');
    const moved = downloads('0.1.2');
    moved.files[3].url = 'https://example.com/ri-desktop_0.1.2_amd64.deb';
    expect(() => debsFromDownloads(moved, '0.1.2')).toThrow('Unexpected deb address');
  });
  it('refuses a downloaded deb whose bytes differ from the list', async () => {
    const debs = debsFromDownloads(downloads('0.1.2'), '0.1.2');
    for (const d of debs) fs.writeFileSync(path.join(root, d.name), d.name);
    await expect(checkDebs(debs, root)).resolves.toBeUndefined();
    fs.writeFileSync(path.join(root, debs[1].name), 'something else');
    await expect(checkDebs(debs, root)).rejects.toThrow('but the release lists');
  });
});

describe('the PKGBUILD', () => {
  const debs = debsFromDownloads(downloads('0.1.2'), '0.1.2');
  const pkgbuild = renderPkgbuild({ version: '0.1.2', pkgrel: 1, debs });

  it('downloads each architecture deb from its release and pins its checksum', () => {
    expect(pkgbuild).toContain('pkgver=0.1.2\npkgrel=1\n');
    expect(pkgbuild).toContain(`source_x86_64=("ri-desktop_\${pkgver}_amd64.deb::${RELEASES}/v\${pkgver}/ri-desktop_\${pkgver}_amd64.deb")`);
    expect(pkgbuild).toContain(`source_aarch64=("ri-desktop_\${pkgver}_arm64.deb::${RELEASES}/v\${pkgver}/ri-desktop_\${pkgver}_arm64.deb")`);
    expect(pkgbuild).toContain(`sha256sums_x86_64=('${sha('ri-desktop_0.1.2_amd64.deb')}')`);
    expect(pkgbuild).toContain(`sha256sums_aarch64=('${sha('ri-desktop_0.1.2_arm64.deb')}')`);
    expect(pkgbuild).toContain(`arch=(${ARCHES.map(a => `'${a.arch}'`).join(' ')})`);
  });
  it("leaves /usr/bin/ri to Ruby and marks the copy as pacman's", () => {
    expect(pkgbuild).toContain('ln -s /opt/Ri/ri "$pkgdir/usr/bin/ri-desktop"');
    expect(pkgbuild).not.toMatch(/\$pkgdir\/usr\/bin\/ri["/]/);
    expect(pkgbuild).toContain(`printf 'pacman\\n' > "$pkgdir/opt/Ri/resources/package-type"`);
    expect(pkgbuild).toContain("options=('!strip' '!debug')");
  });
  it('refuses a bad pkgrel', () => {
    expect(() => renderPkgbuild({ version: '0.1.2', pkgrel: 0, debs })).toThrow('Bad pkgrel');
  });
});

describe('what the AUR gets', () => {
  const debs = (version: string) => debsFromDownloads(downloads(version), version);
  const srcinfo = (pkgver: string, pkgrel: number) => `pkgbase = ri-bin\n\tpkgdesc = Ri\n\tpkgver = ${pkgver}\n\tpkgrel = ${pkgrel}\n\tarch = x86_64\n`;
  const published = (version: string, pkgrel: number) =>
    ({ srcinfo: srcinfo(version, pkgrel), pkgbuild: renderPkgbuild({ version, pkgrel, debs: debs(version) }), install: fs.readFileSync(INSTALL_SCRIPT, 'utf8') });

  it('reads pkgver and pkgrel from .SRCINFO', () => {
    expect(parseSrcinfo(srcinfo('0.1.2', 3))).toEqual({ pkgver: '0.1.2', pkgrel: 3 });
    expect(parseSrcinfo(undefined)).toBeNull();
    expect(parseSrcinfo('')).toBeNull();
  });
  it('starts a new package, and each new version, at pkgrel 1', () => {
    expect(plan({ version: '0.1.2', debs: debs('0.1.2') })).toMatchObject({ publish: true, pkgver: '0.1.2', pkgrel: 1 });
    expect(plan({ version: '0.1.5', debs: debs('0.1.5'), current: published('0.1.2', 2) })).toMatchObject({ publish: true, pkgver: '0.1.5', pkgrel: 1 });
  });
  it('skips a package the AUR already has', () => {
    expect(plan({ version: '0.1.2', debs: debs('0.1.2'), current: published('0.1.2', 2) })).toEqual({ publish: false, reason: 'the AUR already has 0.1.2-2' });
  });
  it('takes the next pkgrel when only the packaging changed', () => {
    const current = { ...published('0.1.2', 2), install: 'post_install() { :; }\n' };
    expect(plan({ version: '0.1.2', debs: debs('0.1.2'), current })).toMatchObject({ publish: true, pkgver: '0.1.2', pkgrel: 3 });
  });
  it('never moves the AUR back to an older stable', () => {
    expect(plan({ version: '0.1.2', debs: debs('0.1.2'), current: published('0.1.5', 1) }))
      .toEqual({ publish: false, reason: 'the AUR has 0.1.5, newer than stable 0.1.2' });
  });
});

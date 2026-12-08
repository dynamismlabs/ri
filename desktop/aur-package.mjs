/**
 * The Arch Linux package: ri-bin on the AUR (docs/publishing.md, "Arch Linux").
 * It repackages the stable release's .deb for x86_64 and aarch64, the way most
 * Electron apps reach Arch. pacman owns the app, and the Ri inside it keeps updating
 * from the feed, exactly as in the deb.
 *
 *   node desktop/aur-package.mjs stable
 *     prints the version the stable channel offers
 *   node desktop/aur-package.mjs render --version <x.y.z> --downloads <downloads.json> --debs <folder> --out <folder> [--current <AUR clone>]
 *     checks both debs against the release's downloads list, writes PKGBUILD and
 *     ri-bin.install, and prints `publish <pkgver>-<pkgrel>` or `skip <reason>`
 *
 * Runs in .github/workflows/aur.yml, which also builds, installs and publishes it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sha256File } from './release-downloads.mjs';

export const FEED = 'https://releases.ri.app/';
export const RELEASES = 'https://github.com/dynamismlabs/ri/releases/download';
export const INSTALL_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'aur', 'ri-bin.install');

/** Each architecture: Arch's name, the deb's, and the downloads list's. */
export const ARCHES = [
  { arch: 'x86_64', deb: 'amd64', listed: 'x64' },
  { arch: 'aarch64', deb: 'arm64', listed: 'arm64' },
];

const debName = (version, deb) => `ri-desktop_${version}_${deb}.deb`;

export function parseVersion(version) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Not a release version: ${version}`);
  return version.split('.').map(Number);
}

/** Negative when a is older than b, as `vercmp` orders plain x.y.z versions. */
export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The version the stable channel offers, from its feed entry. The package doesn't rest
 * on this alone: every deb must match the release's downloads list and its attestation. */
export function stableVersion(entry) {
  const release = JSON.parse(Buffer.from(entry.payload, 'base64').toString('utf8'));
  if (release.channel !== 'stable' || release.platform !== 'linux') throw new Error(`Not the stable Linux feed entry: ${release.channel} ${release.platform}`);
  if (release.withdrawn) throw new Error(`Stable ${release.version} is withdrawn`);
  parseVersion(release.version);
  return release.version;
}

/** Each architecture's deb from a version's downloads list, with the checksum it promises. */
export function debsFromDownloads(downloads, version) {
  if (downloads.version !== version) throw new Error(`The downloads list is for ${downloads.version}, not ${version}`);
  return ARCHES.map(({ arch, deb, listed }) => {
    const file = downloads.files.find(f => f.platform === 'linux' && f.kind === 'deb' && f.arch === listed);
    if (!file) throw new Error(`${version} has no ${listed} deb`);
    if (file.name !== debName(version, deb)) throw new Error(`Unexpected deb name ${file.name}`);
    if (file.url !== `${RELEASES}/v${version}/${file.name}`) throw new Error(`Unexpected deb address ${file.url}`);
    if (!/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error(`No checksum for ${file.name}`);
    return { arch, deb, name: file.name, sha256: file.sha256 };
  });
}

/** Hashes the downloaded debs and refuses any that differs from the list. */
export async function checkDebs(debs, folder) {
  for (const deb of debs) {
    const { sha256 } = await sha256File(path.join(folder, deb.name));
    if (sha256 !== deb.sha256) throw new Error(`${deb.name} is ${sha256}, but the release lists ${deb.sha256}`);
  }
}

const q = value => `'${value}'`;

export function renderPkgbuild({ version, pkgrel, debs }) {
  parseVersion(version);
  if (!Number.isInteger(pkgrel) || pkgrel < 1) throw new Error(`Bad pkgrel ${pkgrel}`);
  const byArch = Object.fromEntries(debs.map(deb => [deb.arch, deb]));
  const lines = [
    '# Maintainer: Ri contributors',
    '# Written by desktop/aur-package.mjs in https://github.com/dynamismlabs/ri for each stable release. Change it there.',
    'pkgname=ri-bin',
    `pkgver=${version}`,
    `pkgrel=${pkgrel}`,
    "pkgdesc='Your agents, tasks and notes in one place, on the AI plans you already pay for'",
    `arch=(${ARCHES.map(a => q(a.arch)).join(' ')})`,
    "url='https://ri.app'",
    // The repository has no license file yet. The deb says "unknown" too.
    "license=('LicenseRef-unknown')",
    // electron-builder's deb dependencies in Arch's names, and what namcap finds the app
    // links beyond them: dbus (Electron), libatomic (the bundled Node), the icon theme.
    "depends=('alsa-lib' 'at-spi2-core' 'dbus' 'gtk3' 'hicolor-icon-theme' 'libatomic' 'libnotify' 'libsecret' 'libxss' 'libxtst' 'nss' 'util-linux-libs' 'xdg-utils')",
    "optdepends=('git: for agents working in git folders'",
    "            'chromium: the agent browser, or any Chromium-based browser'",
    "            'libappindicator-gtk3: the tray icon on desktops that need it')",
    "provides=('ri-desktop')",
    "conflicts=('ri-desktop')",
    "options=('!strip' '!debug')",
    'install=ri-bin.install',
    ...ARCHES.map(({ arch, deb }) => `source_${arch}=("${debName('${pkgver}', deb)}::${RELEASES}/v\${pkgver}/${debName('${pkgver}', deb)}")`),
    ...ARCHES.map(({ arch }) => `sha256sums_${arch}=(${q(byArch[arch].sha256)})`),
    '',
    'package() {',
    '  bsdtar -xf data.tar.* -C "$pkgdir"',
    '  # pacman owns this copy, so the app says to update it with the system (desktop/shell-update.ts).',
    `  printf 'pacman\\n' > "$pkgdir/opt/Ri/resources/package-type"`,
    "  # /usr/bin/ri is Ruby's documentation tool (ruby-rdoc). The app is ri-desktop, and",
    "  # Ri's own ri command goes in ~/.local/bin from the app's Settings, as on every Linux.",
    '  install -d "$pkgdir/usr/bin"',
    '  ln -s /opt/Ri/ri "$pkgdir/usr/bin/ri-desktop"',
    '  rm -rf "$pkgdir/usr/share/doc"',
    '  install -d "$pkgdir/usr/share/licenses/$pkgname"',
    '  ln -s /opt/Ri/LICENSE.electron.txt /opt/Ri/LICENSES.chromium.html "$pkgdir/usr/share/licenses/$pkgname/"',
    '}',
    '',
  ];
  return lines.join('\n');
}

/** The pkgver and pkgrel a package's .SRCINFO declares, or null for a package not on the AUR yet. */
export function parseSrcinfo(text) {
  if (!text) return null;
  const field = name => text.match(new RegExp(`^\\s*${name} = (.+)$`, 'm'))?.[1].trim();
  const pkgver = field('pkgver');
  const pkgrel = Number(field('pkgrel'));
  return pkgver && Number.isInteger(pkgrel) ? { pkgver, pkgrel } : null;
}

/**
 * What the AUR should get. A new version starts at pkgrel 1, a packaging change to the
 * version already there takes the next pkgrel, and an identical package is skipped.
 * The AUR never moves back: a withdrawn stable stays until a newer version ships.
 * `current` is the AUR clone's files ({ srcinfo, pkgbuild, install }), empty for a new package.
 */
export function plan({ version, debs, current = {} }) {
  const install = fs.readFileSync(INSTALL_SCRIPT, 'utf8');
  const published = parseSrcinfo(current.srcinfo);
  const render = pkgrel => ({ pkgver: version, pkgrel, pkgbuild: renderPkgbuild({ version, pkgrel, debs }), install });
  if (!published) return { publish: true, ...render(1) };
  const order = compareVersions(version, published.pkgver);
  if (order < 0) return { publish: false, reason: `the AUR has ${published.pkgver}, newer than stable ${version}` };
  if (order > 0) return { publish: true, ...render(1) };
  const same = render(published.pkgrel);
  if (same.pkgbuild === current.pkgbuild && same.install === current.install) return { publish: false, reason: `the AUR already has ${version}-${published.pkgrel}` };
  return { publish: true, ...render(published.pkgrel + 1) };
}

const read = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined);

const invoked = (() => {
  try { return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1] ?? '')).href; } catch { return false; }
})();
if (invoked) {
  const [command] = process.argv.slice(2);
  const { values: v } = parseArgs({ args: process.argv.slice(3), options: {
    version: { type: 'string' }, downloads: { type: 'string' }, debs: { type: 'string' }, out: { type: 'string' }, current: { type: 'string' },
  } });
  if (command === 'stable') {
    const response = await fetch(new URL('stable-linux-x64.json', FEED));
    if (!response.ok) throw new Error(`The stable feed answered ${response.status}`);
    console.info(stableVersion(await response.json()));
  } else if (command === 'render') {
    for (const key of ['version', 'downloads', 'debs', 'out']) if (!v[key]) throw new Error(`Missing --${key}`);
    const debs = debsFromDownloads(JSON.parse(fs.readFileSync(v.downloads, 'utf8')), v.version);
    await checkDebs(debs, v.debs);
    const current = v.current ? { srcinfo: read(path.join(v.current, '.SRCINFO')), pkgbuild: read(path.join(v.current, 'PKGBUILD')), install: read(path.join(v.current, 'ri-bin.install')) } : {};
    const result = plan({ version: v.version, debs, current });
    fs.mkdirSync(v.out, { recursive: true });
    if (result.publish) {
      fs.writeFileSync(path.join(v.out, 'PKGBUILD'), result.pkgbuild);
      fs.writeFileSync(path.join(v.out, 'ri-bin.install'), result.install);
      console.info(`publish ${result.pkgver}-${result.pkgrel}`);
    } else {
      // The workflow still builds and installs this version's package as a check.
      const build = plan({ version: v.version, debs });
      fs.writeFileSync(path.join(v.out, 'PKGBUILD'), build.pkgbuild);
      fs.writeFileSync(path.join(v.out, 'ri-bin.install'), build.install);
      console.info(`skip ${result.reason}`);
    }
  } else throw new Error('Use stable or render');
}

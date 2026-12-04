/**
 * Compile the Mac app icon from its Icon Composer file, assets/brand/Ri.icon.
 *
 * Writes assets/brand/icons/Assets.car, where every Mac since macOS 11 finds the
 * icon (macOS 26 and later draw it with Liquid Glass and the dark, tinted and clear
 * looks, older Macs use the flat images in it, up to 1024px), and icon.icns, a last
 * fallback up to 256px. Then records a hash of Ri.icon in mac-icon.sha256 so
 * desktop/mac-icon.test.ts can tell when the compiled icon is out of date.
 *
 * Needs Xcode 26 or later. Without it, push the change instead: the Mac icon
 * workflow (.github/workflows/mac-icon.yml) compiles it and commits the result.
 *
 *   pnpm icon:mac                      compile if Ri.icon changed
 *   pnpm icon:mac --force              compile anyway
 *   pnpm icon:mac --previews <folder>  also export PNG previews of every look
 *
 * actool's output differs byte for byte on every run, so it only runs when Ri.icon
 * changed. Otherwise every compile would be a new commit.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MAC_ICON_SOURCE = 'assets/brand/Ri.icon';
export const MAC_ICON_CATALOG = 'assets/brand/icons/Assets.car';
export const MAC_ICON_ICNS = 'assets/brand/icons/icon.icns';
export const MAC_ICON_STAMP = 'assets/brand/icons/mac-icon.sha256';
/** The icon's name inside Assets.car, which the app's CFBundleIconName points at. */
export const MAC_ICON_NAME = 'Icon';
/** The oldest macOS Ri runs on (MAC_MINIMUM_SYSTEM_VERSION, which a test holds this to),
 * so actool builds Assets.car for it. */
export const MAC_ICON_MINIMUM_MACOS = '13.5';

function files(folder, base = folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return files(file, base);
    return entry.name === '.DS_Store' ? [] : [path.relative(base, file).split(path.sep).join('/')];
  });
}

/** A hash of every file in Ri.icon. Finder's .DS_Store files don't count. */
export function macIconSourceHash(repo) {
  const source = path.join(repo, MAC_ICON_SOURCE);
  const hash = crypto.createHash('sha256');
  for (const name of files(source).sort()) hash.update(name).update('\0').update(fs.readFileSync(path.join(source, name))).update('\0');
  return hash.digest('hex');
}

function developerDirectory() {
  try {
    const actool = execFileSync('/usr/bin/xcrun', ['--find', 'actool'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const version = execFileSync('/usr/bin/xcrun', ['actool', '--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const major = Number(version.match(/<key>short-bundle-version<\/key>\s*<string>(\d+)/)?.[1]);
    if (major >= 26) return actool.slice(0, actool.indexOf('/usr/bin/actool'));
  } catch { /* no Xcode, or only the Command Line Tools */ }
  return null;
}

function requireXcode() {
  if (process.platform !== 'darwin') throw new Error('Compiling the Mac icon needs a Mac with Xcode 26 or later. Push the change and the Mac icon workflow compiles it.');
  const developer = developerDirectory();
  if (!developer) throw new Error('Compiling the Mac icon needs Xcode 26 or later (the Command Line Tools alone have no actool). Install Xcode, or push the change and the Mac icon workflow compiles it.');
  return developer;
}

function compile(repo) {
  requireXcode();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-mac-icon-'));
  try {
    // actool names the icon after its file, so compile a copy named Icon.icon.
    const source = path.join(temp, `${MAC_ICON_NAME}.icon`);
    const out = path.join(temp, 'out');
    fs.cpSync(path.join(repo, MAC_ICON_SOURCE), source, { recursive: true });
    fs.mkdirSync(out);
    // The call electron-builder makes for an Icon Composer icon, with Ri's real minimum macOS.
    execFileSync('/usr/bin/xcrun', ['actool', source, '--compile', out, '--output-format', 'human-readable-text', '--notices', '--warnings',
      '--output-partial-info-plist', path.join(out, 'partial.plist'), '--app-icon', MAC_ICON_NAME, '--include-all-app-icons',
      '--enable-on-demand-resources', 'NO', '--development-region', 'en', '--target-device', 'mac',
      '--minimum-deployment-target', MAC_ICON_MINIMUM_MACOS, '--platform', 'macosx'], { stdio: 'inherit' });
    fs.copyFileSync(path.join(out, 'Assets.car'), path.join(repo, MAC_ICON_CATALOG));
    fs.copyFileSync(path.join(out, `${MAC_ICON_NAME}.icns`), path.join(repo, MAC_ICON_ICNS));
    fs.writeFileSync(path.join(repo, MAC_ICON_STAMP), `${macIconSourceHash(repo)}\n`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

/** PNGs of each look, rendered by Icon Composer's own tool. Optional: skipped when it's missing. */
function exportPreviews(repo, folder) {
  const developer = requireXcode();
  const source = path.join(repo, MAC_ICON_SOURCE);
  const ictool = path.join(path.dirname(developer), 'Applications/Icon Composer.app/Contents/Executables/ictool');
  if (!fs.existsSync(ictool)) return console.warn(`No previews: ${ictool} is missing.`);
  fs.mkdirSync(folder, { recursive: true });
  for (const rendition of ['Default', 'Dark', 'TintedLight', 'TintedDark', 'ClearLight', 'ClearDark']) {
    execFileSync(ictool, [source, '--export-image', '--output-file', path.join(folder, `${rendition}.png`),
      '--platform', 'macOS', '--rendition', rendition, '--width', '512', '--height', '512', '--scale', '2'], { stdio: 'inherit' });
  }
  console.info(`Previews: ${folder}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const repo = fileURLToPath(new URL('../', import.meta.url));
  const args = process.argv.slice(2);
  const previews = args.includes('--previews') ? path.resolve(args[args.indexOf('--previews') + 1]) : null;
  const stamp = fs.existsSync(path.join(repo, MAC_ICON_STAMP)) ? fs.readFileSync(path.join(repo, MAC_ICON_STAMP), 'utf8').trim() : '';
  const current = stamp === macIconSourceHash(repo) && fs.existsSync(path.join(repo, MAC_ICON_CATALOG));
  try {
    if (current && !args.includes('--force')) console.info('The Mac icon is already compiled from the current Ri.icon.');
    else {
      compile(repo);
      console.info(`Compiled ${MAC_ICON_SOURCE} into ${MAC_ICON_CATALOG} and ${MAC_ICON_ICNS}.`);
    }
    if (previews) exportPreviews(repo, previews);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

// Temporary diagnostic branch only. Never publish this modified app.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const asar = createRequire(require.resolve('electron-builder'))('@electron/asar');
const app = path.resolve(process.env.RI_DESKTOP_PACKAGE);
assert(app.startsWith(path.resolve('diagnostic-app') + path.sep));
const resources = process.platform === 'darwin' ? path.join(app, 'Contents/Resources') : path.join(app, 'resources');
const archive = path.join(resources, 'app.asar');
const original = archive + '.diagnostic-original';
assert(!fs.existsSync(original));
fs.copyFileSync(archive, original);
const unpacked = path.resolve('diagnostic-shell');
assert(!fs.existsSync(unpacked));
asar.extractAll(original, unpacked);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const before = Object.fromEntries(fs.readdirSync(unpacked).filter(name => fs.statSync(path.join(unpacked, name)).isFile()).map(name => [name, hash(fs.readFileSync(path.join(unpacked, name)))]));
for (const name of ['main.cjs', 'preload.cjs']) {
  assert(name in before);
  fs.copyFileSync(path.resolve('dist/desktop', name), path.join(unpacked, name));
}
await asar.createPackage(unpacked, archive + '.fixed');
fs.renameSync(archive + '.fixed', archive);
const after = Object.fromEntries(Object.keys(before).map(name => [name, hash(asar.extractFile(archive, name))]));
assert.deepEqual(Object.keys(before).filter(name => before[name] !== after[name]).sort(), ['main.cjs', 'preload.cjs']);
if (process.platform === 'darwin') {
  const headerHash = hash(asar.getRawHeader(archive).headerString);
  execFileSync('python3', ['-c', "import plistlib,sys; p=sys.argv[1]; d=plistlib.load(open(p,'rb')); i=d.get('ElectronAsarIntegrity',{}); entry=i.get('Resources/app.asar'); entry.update(algorithm='SHA256',hash=sys.argv[2]) if entry is not None else None; plistlib.dump(d,open(p,'wb'))", path.join(app, 'Contents/Info.plist'), headerHash]);
  // Re-seal only this disposable app, preserving entitlements and signed
  // nested binaries. This is explicitly an ad-hoc diagnostic, not a release.
  execFileSync('codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements,flags', app], { stdio: 'inherit' });
}
fs.mkdirSync('release/qualification', { recursive: true });
fs.writeFileSync('release/qualification/diagnostic-shell.json', JSON.stringify({
  candidate: process.env.GITHUB_SHA, platform: process.platform, arch: process.arch,
  originalAsar: hash(fs.readFileSync(original)), diagnosticAsar: hash(fs.readFileSync(archive)),
  changedFiles: ['main.cjs', 'preload.cjs'], before, after,
  backendAndRuntimeRebuilt: false, macSigning: process.platform === 'darwin' ? 'ad-hoc diagnostic only' : null,
}, null, 2));
console.log('Only main.cjs and preload.cjs changed in the disposable diagnostic shell.');

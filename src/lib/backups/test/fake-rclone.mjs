// A stand-in for rclone in tests (cloud.ts runs a .mjs with Node). A remote
// `name:path` is the folder FAKE_RCLONE_ROOT/name/path. FAKE_RCLONE_REMOTES
// lists the remotes, and FAKE_RCLONE_FAIL names a command that fails.
import fs from 'node:fs';
import path from 'node:path';

const [command, ...args] = process.argv.slice(2);
const root = process.env.FAKE_RCLONE_ROOT;
const remotes = (process.env.FAKE_RCLONE_REMOTES ?? '').split(',').filter(Boolean);

function local(remote) {
  const m = /^([^:]+):(.*)$/.exec(remote);
  if (!m || !remotes.includes(m[1])) {
    console.error(`2026/12/08 03:30:00 CRITICAL: Failed to create file system for "${remote}": didn't find section in config file`);
    process.exit(1);
  }
  return path.join(root, m[1], m[2]);
}

if (process.env.FAKE_RCLONE_FAIL === command) {
  console.error('2026/12/08 03:30:00 ERROR : Attempt 3/3 failed with 1 errors and: 401 unauthorized');
  console.error('2026/12/08 03:30:00 Failed to copy: 401 unauthorized');
  process.exit(1);
}

function copyDir(src, dest, exclude) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (exclude && e.name === exclude) continue;
    if (e.isDirectory()) copyDir(path.join(src, e.name), path.join(dest, e.name));
    else fs.copyFileSync(path.join(src, e.name), path.join(dest, e.name));
  }
}

switch (command) {
  case 'listremotes':
    for (const r of remotes) console.log(`${r}:`);
    break;
  case 'copy': {
    const exclude = args.includes('--exclude') ? args[args.indexOf('--exclude') + 1].replace(/^\//, '') : null;
    copyDir(args[0], local(args[1]), exclude);
    break;
  }
  case 'copyto':
    fs.mkdirSync(path.dirname(local(args[1])), { recursive: true });
    fs.copyFileSync(args[0], local(args[1]));
    break;
  case 'lsf': {
    const dir = local(args[args.length - 1]);
    if (!fs.existsSync(dir)) {
      console.error(`2026/12/08 03:30:00 ERROR : : error listing: directory not found`);
      process.exit(3);
    }
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) console.log(`${e.name}/`);
    break;
  }
  case 'cat': {
    const file = local(args[0]);
    if (!fs.existsSync(file)) {
      console.error('2026/12/08 03:30:00 ERROR : object not found');
      process.exit(3);
    }
    process.stdout.write(fs.readFileSync(file));
    break;
  }
  case 'purge':
    fs.rmSync(local(args[0]), { recursive: true, force: true });
    break;
  default:
    console.error(`unknown command ${command}`);
    process.exit(1);
}

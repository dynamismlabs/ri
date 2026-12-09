/**
 * The two transforms a backup gets on its way to its place (docs/backups.md):
 *
 * - The database is compressed with zstd, built into Node, so nothing needs
 *   installing on any platform. gzip stands in on a Node without zstd.
 * - The Home's secrets (`.config`: Connector tokens, the host token, team
 *   keys) are locked into one file with the Home's recovery key, so a backup
 *   in iCloud Drive or a bucket never holds them in the clear. Without the
 *   key a backup still restores everything else, and the person reconnects.
 *
 * The recovery key is 32 random bytes, written as 13 groups of 4 base32
 * characters. It isn't a password: nobody types it from memory, so it needs
 * no stretching, and each locked file derives its own AES-256-GCM key from it
 * with HKDF and a fresh salt.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';

/** zstd arrived in Node 22.15 and 23.8, after the `@types/node` this checkout uses. */
const zstdZlib = zlib as typeof zlib & {
  createZstdCompress?: (options?: { params?: Record<number, number> }) => NodeJS.ReadWriteStream;
  createZstdDecompress?: () => NodeJS.ReadWriteStream;
  constants: typeof zlib.constants & { ZSTD_c_compressionLevel?: number };
};

// ─── compression ───────────────────────────────────────────────────────────

export interface Codec {
  ext: '.zst' | '.gz';
  compress: () => NodeJS.ReadWriteStream;
  decompress: () => NodeJS.ReadWriteStream;
}

const zstd = typeof zstdZlib.createZstdCompress === 'function' && typeof zstdZlib.constants.ZSTD_c_compressionLevel === 'number';

/** The codec this Node writes with. */
export function writeCodec(): Codec {
  return zstd ? codecFor('.zst') : codecFor('.gz');
}

/** The codec for a file with this extension. */
export function codecFor(ext: string): Codec {
  if (ext === '.zst') {
    if (!zstd) throw new Error('This Ri runs on a Node without zstd, so it can\'t open this backup. Update Ri, then try again.');
    return {
      ext: '.zst',
      compress: () => zstdZlib.createZstdCompress!({ params: { [zstdZlib.constants.ZSTD_c_compressionLevel!]: 3 } }),
      decompress: () => zstdZlib.createZstdDecompress!(),
    };
  }
  if (ext === '.gz') {
    return { ext: '.gz', compress: () => zlib.createGzip({ level: 6 }), decompress: () => zlib.createGunzip() };
  }
  throw new Error(`Unknown compressed file type ${ext}`);
}

/** A pass-through that hashes and counts what flows through it. */
function measure(): { stream: Transform; result: () => { sha256: string; size: number } } {
  const hash = crypto.createHash('sha256');
  let size = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      size += chunk.length;
      done(null, chunk);
    },
  });
  return { stream, result: () => ({ sha256: hash.digest('hex'), size }) };
}

/** Compress `src` into `dest`. Returns the checksum and size of what was written. */
export async function compressFile(src: string, dest: string, codec: Codec): Promise<{ sha256: string; size: number }> {
  const written = measure();
  await pipeline(
    fs.createReadStream(/* turbopackIgnore: true */ src),
    codec.compress(),
    written.stream,
    fs.createWriteStream(/* turbopackIgnore: true */ dest, { mode: 0o600 }),
  );
  return written.result();
}

/**
 * Decompress `src`, hashing what comes out. Written to `dest` when given,
 * otherwise only hashed, which is how a check proves the database inside
 * would restore without needing the disk space to restore it.
 */
export async function decompressFile(src: string, codec: Codec, dest?: string): Promise<{ sha256: string; size: number }> {
  const out = measure();
  const sink = dest
    ? fs.createWriteStream(/* turbopackIgnore: true */ dest, { mode: 0o600 })
    : new Writable({ write: (_chunk, _encoding, done) => done() });
  await pipeline(fs.createReadStream(/* turbopackIgnore: true */ src), codec.decompress(), out.stream, sink);
  return out.result();
}

// ─── recovery key ─────────────────────────────────────────────────────────

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function toBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function fromBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('not base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

const KEY_BYTES = 32;
/** 32 bytes are 52 base32 characters. */
const KEY_CHARS = Math.ceil((KEY_BYTES * 8) / 5);

/** A new recovery key, as a person sees it: `ABCD-EFGH-...`, 13 groups. */
export function newRecoveryKey(): string {
  return formatRecoveryKey(toBase32(crypto.randomBytes(KEY_BYTES)));
}

function formatRecoveryKey(chars: string): string {
  return chars.match(/.{1,4}/g)!.join('-');
}

/**
 * The key's bytes from however it was pasted or typed: any case, with or
 * without dashes and spaces, and the letters people mix up for digits (O for
 * 0, I and L for 1) read as the letters base32 has. Null when it isn't a key.
 */
export function parseRecoveryKey(input: string): Buffer | null {
  const chars = input.toUpperCase().replace(/[\s-]/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  if (chars.length !== KEY_CHARS || /[^A-Z2-7]/.test(chars)) return null;
  try {
    const bytes = fromBase32(chars);
    return bytes.length === KEY_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/** A short public name for a key, kept beside what it locked, so a wrong key is named as such. */
export function recoveryKeyId(key: Buffer): string {
  return crypto.createHash('sha256').update('ri-backup-key-id').update(key).digest('hex').slice(0, 12);
}

// ─── secrets ───────────────────────────────────────────────────────────────

const MAGIC = Buffer.from('RIBS');
const VERSION = 1;
const INFO = Buffer.from('ri-backup-secrets-v1');

export interface SecretFile {
  /** Path inside the backup, POSIX separators (`.config/...`). */
  path: string;
  data: Buffer;
}

/** Lock `files` with the recovery key into one buffer. */
export function lockSecrets(files: SecretFile[], key: Buffer): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const aesKey = Buffer.from(crypto.hkdfSync('sha256', key, salt, INFO, 32));
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  const header = Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv]);
  cipher.setAAD(header);
  const plain = Buffer.from(JSON.stringify({ files: files.map((f) => ({ path: f.path, data: f.data.toString('base64') })) }));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([header, cipher.getAuthTag(), body]);
}

export class WrongRecoveryKeyError extends Error {
  constructor() {
    super("That recovery key doesn't open this backup's secrets.");
  }
}

/** Open what `lockSecrets` locked. Throws `WrongRecoveryKeyError` for any other key. */
export function unlockSecrets(locked: Buffer, key: Buffer): SecretFile[] {
  const headerLength = MAGIC.length + 1 + 16 + 12;
  if (locked.length < headerLength + 16 || !locked.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('This file is not a Ri backup secrets file.');
  }
  if (locked[MAGIC.length] !== VERSION) throw new Error(`Unsupported secrets format ${locked[MAGIC.length]}.`);
  const header = locked.subarray(0, headerLength);
  const salt = header.subarray(MAGIC.length + 1, MAGIC.length + 17);
  const iv = header.subarray(MAGIC.length + 17);
  const tag = locked.subarray(headerLength, headerLength + 16);
  const body = locked.subarray(headerLength + 16);
  const aesKey = Buffer.from(crypto.hkdfSync('sha256', key, salt, INFO, 32));
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  let plain: Buffer;
  try {
    plain = Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new WrongRecoveryKeyError();
  }
  const parsed = JSON.parse(plain.toString('utf8')) as { files: { path: string; data: string }[] };
  return parsed.files.map((f) => ({ path: f.path, data: Buffer.from(f.data, 'base64') }));
}

/**
 * Runs a local embedding model in a child Node process.
 *
 * A child, not the server's own thread: a model holds 200 to 700 MB while
 * loaded, onnxruntime is native code, and better-sqlite3 means the server's
 * one thread must never wait on it. So the model loads on first use, answers
 * one record at a time over IPC, and exits after five idle minutes, which
 * gives its memory back. A crash takes the child, never the server, and the
 * next request starts a new one.
 *
 * The child's code is the string below, run with `node -e`, so no extra file
 * has to ship or be found at runtime. It loads onnxruntime and the tokenizer
 * from the installation by absolute path, resolved here (the way the HEIC
 * decoder loads libheif). A query waits for at most the one record in
 * progress, never a whole backfill (docs/search.md).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runtimeRequire } from '@/lib/releases/runtime-identity';
import { untraced } from '@/lib/utils/untraced';
import type { LocalModel } from './model';

const IDLE_MS = 5 * 60_000;
const LOAD_TIMEOUT_MS = 2 * 60_000;
/** One record, at the model's full length, takes under a second on a laptop. */
const RECORD_TIMEOUT_MS = 2 * 60_000;
const CRASH_WINDOW_MS = 60_000;

const CHILD_SOURCE = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const config = JSON.parse(process.env.RI_EMBEDDING_ENGINE);
const ort = require(config.ort);
const { Tokenizer } = require(config.tokenizers);
const read = (name) => JSON.parse(fs.readFileSync(path.join(config.dir, name), 'utf8'));
let session, tokenizer, inputs;
function tokens(text) {
  const ids = tokenizer.encode(text).ids;
  if (ids.length <= config.maxTokens) return ids;
  // Keep the start marker, the first tokens, and the end marker.
  return [...ids.slice(0, config.maxTokens - 1), ids[ids.length - 1]];
}
const int64 = (values, n) => new ort.Tensor('int64', values, [1, n]);
async function embed(text) {
  const ids = tokens(text);
  const n = ids.length;
  const feeds = { input_ids: int64(BigInt64Array.from(ids, BigInt), n), attention_mask: int64(new BigInt64Array(n).fill(1n), n) };
  for (const name of session.inputNames) {
    const meta = inputs[name];
    // BERT-style graphs take segment ids (all one segment here), decoder ones positions.
    if (name === 'token_type_ids') feeds[name] = int64(new BigInt64Array(n), n);
    else if (name === 'position_ids') feeds[name] = int64(BigInt64Array.from({ length: n }, (_, i) => BigInt(i)), n);
    // A decoder exported for generation takes a key-value cache: empty, since
    // each record is read whole. Multimodal graphs take image, video and audio
    // features: none, for text.
    else if (name.startsWith('past_key_values.') || /_features$/.test(name)) {
      const shape = meta.shape.map((d, i) => (typeof d === 'number' ? d : name.startsWith('past_key_values.') && i === 0 ? 1 : 0));
      feeds[name] = new ort.Tensor(meta.type, meta.type === 'float16' ? new Uint16Array(0) : new Float32Array(0), shape);
    }
  }
  let vector;
  if (config.pooling === 'sentence') {
    vector = Float32Array.from((await session.run(feeds, ['sentence_embedding'])).sentence_embedding.data);
  } else {
    const hidden = (await session.run(feeds, ['last_hidden_state'])).last_hidden_state;
    const width = hidden.dims[2];
    vector = new Float32Array(width);
    if (config.pooling === 'cls') vector.set(hidden.data.subarray(0, width));
    else if (config.pooling === 'last') vector.set(hidden.data.subarray((n - 1) * width, n * width));
    else for (let row = 0; row < n; row++) for (let col = 0; col < width; col++) vector[col] += hidden.data[row * width + col] / n;
  }
  let length = 0;
  for (const value of vector) length += value * value;
  length = Math.sqrt(length) || 1;
  return vector.map((value) => value / length);
}
let queue = Promise.resolve();
process.on('message', (message) => {
  queue = queue.then(async () => {
    try { process.send({ id: message.id, vector: await embed(message.text) }); }
    catch (error) { process.send({ id: message.id, error: String((error && error.message) || error) }); }
  });
});
process.on('disconnect', () => process.exit(0));
(async () => {
  tokenizer = new Tokenizer(read('tokenizer.json'), read('tokenizer_config.json'));
  session = await ort.InferenceSession.create(path.join(config.dir, config.model), config.session);
  inputs = Object.fromEntries((session.inputMetadata || []).map((meta) => [meta.name, meta]));
  process.send({ ready: true });
})().catch((error) => process.send({ fatal: String((error && error.message) || error) }, () => process.exit(1)));
`;

interface Job { text: string; query: boolean; resolve: (vector: Float32Array) => void; reject: (error: Error) => void }
type ChildMessage = { ready: true } | { fatal: string } | { id: number; vector: Float32Array } | { id: number; error: string };

/** What the child needs from the environment, and nothing else (no keys, no Home paths). */
function passThrough(): Record<string, string> {
  const names = ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'LANG'];
  return Object.fromEntries(names.flatMap((name) => { const value = process.env[name]; return value === undefined ? [] : [[name, value]]; }));
}

/** Threads for one record: half the cores, at most four, so a backfill leaves the computer usable. */
function engineThreads(): number {
  return Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2)));
}

/**
 * How the child opens the model. On an x64 processor without VNNI (AMD before
 * Zen 4, Intel before Ice Lake, so many Windows and Linux PCs), onnxruntime's
 * fast 8-bit math adds pairs of products into 16 bits, and they overflow.
 * Measured on GitHub's runners (2026-12-09): on an AMD EPYC 7763, Linux and
 * Windows alike, Granite 97M scored 0.999 for every text and Nomic, Arctic L
 * and BGE-M3 drifted by up to 0.02. With x64quantprecision every model gave
 * the same numbers on every processor tried. On processors
 * with VNNI both give identical vectors, but the exact math makes the 8-bit
 * models (BGE-M3, Arctic, GTE ModernBERT, Granite) two to three times slower
 * to load and run. A wrong answer costs more than a slow one, and Windows has
 * no way to ask for VNNI from Node, so it's on for every x64 processor. Apple
 * chips and arm64 never take that path, and the default 4-bit model doesn't
 * either (docs/search.md).
 */
export function sessionOptions() {
  return {
    executionProviders: ['cpu'],
    intraOpNumThreads: engineThreads(),
    interOpNumThreads: 1,
    extra: { session: { x64quantprecision: '1' } },
  };
}

/** The model files are complete, by size. Their hashes were checked when they were installed. */
export function modelFilesPresent(model: LocalModel, dir: string): boolean {
  return model.files.every((file) => {
    try { return fs.statSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, file.name)).size === file.size; }
    catch { return false; }
  });
}

export class LocalEmbeddingEngine {
  private child?: ChildProcess;
  private loading?: Promise<ChildProcess>;
  private jobs: Job[] = [];
  private current?: { id: number; job: Job; timer: NodeJS.Timeout };
  private nextId = 1;
  private idle?: NodeJS.Timeout;
  private crashes: number[] = [];
  private stderr = '';

  /** `node` runs the model instead of this process's own Node (the packaged runtime's, in its smoke test). */
  constructor(
    private readonly model: LocalModel,
    private readonly dir: string,
    private readonly options: { idleMs?: number; node?: string; spawnChild?: typeof spawn } = {},
  ) {}

  /** Vectors for these texts, in order. Queries go ahead of records waiting to be indexed. */
  embed(texts: string[], kind: 'query' | 'document'): Promise<Float32Array[]> {
    return Promise.all(texts.map((text) => new Promise<Float32Array>((resolve, reject) => {
      const job = { text, query: kind === 'query', resolve, reject };
      if (job.query) {
        const firstDocument = this.jobs.findIndex((waiting) => !waiting.query);
        this.jobs.splice(firstDocument === -1 ? this.jobs.length : firstDocument, 0, job);
      } else this.jobs.push(job);
      void this.pump();
    })));
  }

  /** Whether the model is loaded now (a search won't wait for it to start). */
  get running(): boolean { return !!this.child && !this.loading; }

  stop(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = undefined;
    const child = this.child;
    this.child = undefined;
    this.loading = undefined;
    if (child && child.exitCode === null) child.kill();
    const error = new Error('The search model stopped.');
    if (this.current) { clearTimeout(this.current.timer); this.current.job.reject(error); this.current = undefined; }
    for (const job of this.jobs.splice(0)) job.reject(error);
  }

  private async pump(): Promise<void> {
    if (this.current || this.jobs.length === 0) return;
    if (this.idle) { clearTimeout(this.idle); this.idle = undefined; }
    let child: ChildProcess;
    try { child = await this.start(); }
    catch (error) {
      for (const job of this.jobs.splice(0)) job.reject(error as Error);
      return;
    }
    if (this.current || this.jobs.length === 0) return;
    const job = this.jobs.shift()!;
    const id = this.nextId++;
    const timer = setTimeout(() => {
      // A record that never answers means the child is stuck: replace it.
      if (this.current?.id !== id) return;
      this.current = undefined;
      job.reject(new Error('The search model took too long.'));
      this.restart();
    }, RECORD_TIMEOUT_MS);
    timer.unref();
    this.current = { id, job, timer };
    child.channel?.ref();
    child.send({ id, text: job.text });
  }

  private settle(message: ChildMessage): void {
    if (!('id' in message) || this.current?.id !== message.id) return;
    const { job, timer } = this.current;
    clearTimeout(timer);
    this.current = undefined;
    if ('error' in message) job.reject(new Error(message.error));
    else job.resolve(message.vector);
    if (this.jobs.length) void this.pump();
    else this.rest();
  }

  /** Nothing to do: let a CLI process exit, and stop the model after a while. */
  private rest(): void {
    this.child?.channel?.unref();
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), this.options.idleMs ?? IDLE_MS);
    this.idle.unref();
  }

  private restart(): void {
    const child = this.child;
    this.child = undefined;
    this.loading = undefined;
    if (child && child.exitCode === null) child.kill('SIGKILL');
    if (this.jobs.length) void this.pump();
  }

  private start(): Promise<ChildProcess> {
    if (this.child && !this.loading) return Promise.resolve(this.child);
    if (this.loading) return this.loading;
    const now = Date.now();
    this.crashes = this.crashes.filter((at) => now - at < CRASH_WINDOW_MS);
    if (this.crashes.length >= 3) return Promise.reject(new Error(`The search model stopped three times in a minute. ${this.stderr.trim().split('\n').at(-1) ?? ''}`.trim()));
    if (!modelFilesPresent(this.model, this.dir)) return Promise.reject(new Error('The search model isn’t installed.'));
    const require = runtimeRequire();
    const config = {
      ort: require.resolve('onnxruntime-node'),
      tokenizers: require.resolve('@huggingface/tokenizers'),
      dir: this.dir,
      model: this.model.modelFile,
      pooling: this.model.pooling,
      session: sessionOptions(),
      maxTokens: this.model.maxTokens,
    };
    this.stderr = '';
    const child = (this.options.spawnChild ?? spawn)(untraced(this.options.node ?? process.execPath), ['-e', CHILD_SOURCE], {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'advanced',
      // Only what Node and onnxruntime need. ELECTRON_RUN_AS_NODE makes an
      // Electron binary act as Node, and plain Node ignores it.
      env: { ...passThrough(), NODE_ENV: process.env.NODE_ENV, ELECTRON_RUN_AS_NODE: '1', ORT_DISABLE_TELEMETRY: '1', RI_EMBEDDING_ENGINE: JSON.stringify(config) },
      windowsHide: true,
    });
    child.unref();
    this.child = child;
    child.stderr?.on('data', (chunk: Buffer) => { this.stderr = (this.stderr + chunk.toString()).slice(-2000); });
    // Its error output is for messages only: an open pipe must not keep a CLI
    // process waiting for the model's idle timeout. The IPC channel is what's
    // held open while records are in flight (pump, rest).
    (child.stderr as { unref?: () => void } | null)?.unref?.();
    const loading = new Promise<ChildProcess>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error('The search model took too long to load.')); this.restart(); }, LOAD_TIMEOUT_MS);
      timer.unref();
      const done = () => { clearTimeout(timer); child.off('message', first); };
      const first = (message: ChildMessage) => {
        if ('ready' in message) { done(); resolve(child); }
        else if ('fatal' in message) { done(); reject(new Error(`The search model couldn’t load: ${message.fatal}`)); }
      };
      child.on('message', first);
      child.once('error', (error) => { done(); reject(error); });
      child.once('exit', (code, signal) => { done(); reject(new Error(`The search model stopped while loading (${signal ?? code}). ${this.stderr.trim().split('\n').at(-1) ?? ''}`.trim())); });
    });
    child.on('message', (message: ChildMessage) => this.settle(message));
    child.on('exit', () => {
      if (this.child !== child) return;
      this.crashes.push(Date.now());
      const loaded = !this.loading;
      this.child = undefined;
      this.loading = undefined;
      if (this.current) {
        clearTimeout(this.current.timer);
        this.current.job.reject(new Error('The search model stopped.'));
        this.current = undefined;
      }
      // A child that failed to load already failed its waiting records (pump).
      if (loaded && this.jobs.length) void this.pump();
    });
    this.loading = loading.then((ready) => { this.loading = undefined; return ready; }, (error) => { this.loading = undefined; throw error; });
    return this.loading;
  }
}

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalEmbeddingEngine } from './engine';
import { LOCAL_MODEL_IDS, LOCAL_MODELS, localModelFolder } from './model';

const gemma = LOCAL_MODELS.embeddinggemma;

/** A stand-in child: answers each text with a vector holding its length, unless told otherwise. */
class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  stderr = Object.assign(new EventEmitter(), { unref: vi.fn() });
  sent: Array<{ id: number; text: string }> = [];
  channel = { ref: vi.fn(), unref: vi.fn() };
  unref = vi.fn();
  hold = false;
  constructor(private readonly load: 'ready' | 'fatal' | 'never' = 'ready') {
    super();
    queueMicrotask(() => {
      if (this.load === 'ready') this.emit('message', { ready: true });
      if (this.load === 'fatal') { this.emit('message', { fatal: 'bad model' }); this.die(1); }
    });
  }
  send(message: { id: number; text: string }) {
    this.sent.push(message);
    if (!this.hold) queueMicrotask(() => this.answer(message.id));
    return true;
  }
  answer(id: number) {
    const message = this.sent.find((sent) => sent.id === id)!;
    this.emit('message', { id, vector: Float32Array.of(message.text.length) });
  }
  kill = vi.fn(() => { this.die(null, 'SIGTERM'); return true; });
  die(code: number | null, signal: string | null = null) {
    if (this.exitCode !== null) return;
    this.exitCode = code ?? 1;
    this.emit('exit', code, signal);
  }
}

let dir: string;
let children: FakeChild[];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-engine-'));
  // The engine starts only when the model's files are all there, by size.
  for (const file of gemma.files) fs.writeFileSync(path.join(dir, file.name), '');
  for (const file of gemma.files) fs.truncateSync(path.join(dir, file.name), file.size);
  children = [];
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.useRealTimers(); });

function engine(next: () => FakeChild = () => new FakeChild(), idleMs?: number) {
  const spawnChild = vi.fn(() => { const child = next(); children.push(child); return child; }) as unknown as typeof spawn;
  return { engine: new LocalEmbeddingEngine(gemma, dir, { spawnChild, idleMs }), spawnChild };
}

describe('the local embedding engine', () => {
  it('starts the model once, answers in order, and runs it as plain Node', async () => {
    const { engine: subject, spawnChild } = engine();
    const vectors = await subject.embed(['a', 'bb', 'ccc'], 'document');
    expect(vectors.map((vector) => vector[0])).toEqual([1, 2, 3]);
    await subject.embed(['dddd'], 'query');
    expect(spawnChild).toHaveBeenCalledOnce();
    const [, args, options] = vi.mocked(spawnChild).mock.calls[0] as unknown as [string, string[], { env: Record<string, string>; stdio: unknown[] }];
    expect(args[0]).toBe('-e');
    expect(options.stdio).toEqual(['ignore', 'ignore', 'pipe', 'ipc']);
    expect(options.env.ELECTRON_RUN_AS_NODE).toBe('1');
    // Nothing from the server's environment beyond what Node needs: no keys, no Home paths.
    expect(Object.keys(options.env).every((name) => !/KEY|TOKEN|SECRET|RI_ROOT|RI_DB/.test(name))).toBe(true);
    expect(JSON.parse(options.env.RI_EMBEDDING_ENGINE)).toMatchObject({ dir, model: 'model_q4.onnx', pooling: 'sentence', maxTokens: 2048 });
    // 8-bit math that can't overflow on x64 processors without VNNI, where the fast path collapses some models.
    expect(JSON.parse(options.env.RI_EMBEDDING_ENGINE).session).toMatchObject({
      executionProviders: ['cpu'], interOpNumThreads: 1, extra: { session: { x64quantprecision: '1' } },
    });
    // Neither the child nor its error pipe keeps a CLI process open once it's answered.
    expect(children[0].unref).toHaveBeenCalled();
    expect(children[0].stderr.unref).toHaveBeenCalled();
    subject.stop();
  });

  it('puts a query ahead of records waiting to be indexed', async () => {
    const { engine: subject } = engine(() => Object.assign(new FakeChild(), { hold: true }));
    const documents = subject.embed(['d1', 'd2', 'd3'], 'document');
    await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(1));
    const query = subject.embed(['q'], 'query');
    const child = children[0];
    child.answer(child.sent[0].id);
    await vi.waitFor(() => expect(child.sent).toHaveLength(2));
    expect(child.sent[1].text).toBe('q');
    for (let next = 1; next < 4; next++) {
      child.answer(child.sent[next].id);
      await vi.waitFor(() => expect(child.sent.length).toBeGreaterThanOrEqual(Math.min(next + 2, 4)));
    }
    expect((await query)[0][0]).toBe(1);
    expect((await documents).map((vector) => vector[0])).toEqual([2, 2, 2]);
    subject.stop();
  });

  it('fails the record in progress when the model stops, and starts a new one for the next', async () => {
    const { engine: subject, spawnChild } = engine(() => Object.assign(new FakeChild(), { hold: true }));
    const first = subject.embed(['lost'], 'document');
    await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(1));
    children[0].die(null, 'SIGSEGV');
    await expect(first).rejects.toThrow('The search model stopped.');
    children.length = 0;
    const second = subject.embed(['next'], 'query');
    await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(1));
    children[0].answer(children[0].sent[0].id);
    expect((await second)[0][0]).toBe(4);
    expect(spawnChild).toHaveBeenCalledTimes(2);
    subject.stop();
  });

  it('fails waiting records once when the model can’t load, without starting it over and over', async () => {
    const { engine: subject, spawnChild } = engine(() => new FakeChild('fatal'));
    await expect(subject.embed(['a', 'b'], 'document')).rejects.toThrow('The search model couldn’t load: bad model');
    expect(spawnChild).toHaveBeenCalledOnce();
  });

  it('gives up for a minute after the model stops three times', async () => {
    const { engine: subject, spawnChild } = engine(() => new FakeChild('fatal'));
    for (let attempt = 0; attempt < 3; attempt++) await expect(subject.embed(['a'], 'document')).rejects.toThrow();
    await expect(subject.embed(['a'], 'document')).rejects.toThrow('stopped three times in a minute');
    expect(spawnChild).toHaveBeenCalledTimes(3);
  });

  it('stops the model after it has been idle, and refuses without its files', async () => {
    const { engine: subject } = engine(undefined, 20);
    await subject.embed(['a'], 'document');
    expect(subject.running).toBe(true);
    // Idle: the CLI may exit, and the model leaves after a while.
    expect(children[0].channel.unref).toHaveBeenCalled();
    await vi.waitFor(() => expect(subject.running).toBe(false));
    expect(children[0].kill).toHaveBeenCalled();
    fs.rmSync(path.join(dir, gemma.files[1].name));
    await expect(subject.embed(['a'], 'document')).rejects.toThrow('isn’t installed');
  });
});

/** Each real model through the real engine, when verified copies are at hand (RI_SEARCH_MODEL_FIXTURE, one folder each). */
describe.skipIf(!process.env.RI_SEARCH_MODEL_FIXTURE)('the real search models', () => {
  it.each(LOCAL_MODEL_IDS)('%s ranks the planet that is red first, at its own vector size', async (id) => {
    const model = LOCAL_MODELS[id];
    const real = new LocalEmbeddingEngine(model, path.join(process.env.RI_SEARCH_MODEL_FIXTURE!, localModelFolder(model)), { idleMs: 1000 });
    try {
      const [query] = await real.embed([`${model.queryPrefix}Which planet is known as the Red Planet?`], 'query');
      const documents = await real.embed([
        'Venus is often called Earth’s twin because of its similar size and proximity.',
        'Mars, known for its reddish appearance, is often referred to as the Red Planet.',
      ].map((text) => model.documentPrefix + text), 'document');
      const scores = documents.map((vector) => vector.reduce((sum, value, index) => sum + value * query[index], 0));
      expect(query).toHaveLength(model.dimensions);
      expect(Math.hypot(...query)).toBeCloseTo(1, 4);
      expect(scores[1]).toBeGreaterThan(scores[0]);
    } finally { real.stop(); }
  }, 60_000);
});

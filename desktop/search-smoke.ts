/**
 * Search by meaning in a packaged runtime, on this platform: the release's own
 * Node loads the release's own onnxruntime build (the one packaging kept) and
 * the tokenizer, and runs every real pinned local model, so each kind of
 * pooling and input is exercised on each platform (docs/search.md).
 *
 *   pnpm exec tsx desktop/search-smoke.ts <runtime package folder>
 *
 * RI_SEARCH_MODEL_FIXTURE names a folder for the models (one folder each).
 * They're downloaded there and checked against their pinned hashes when
 * missing, so CI caches them once per revision. On an Intel Mac, where there is no engine build, it checks that
 * packaging kept none and that Ri says why.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadModelFile, verifyModelFile } from '../src/lib/stt/managed/download';
import { LocalEmbeddingEngine } from '../src/lib/embeddings/local/engine';
import { LOCAL_MODEL_IDS, LOCAL_MODELS, localEnginePlatform, localModelFolder, localModelUrl, type LocalModel } from '../src/lib/embeddings/local/model';

async function main() {
  const runtime = process.argv[2];
  assert(runtime, 'Name the runtime package folder (release/ri-runtime-<version>-<platform>-<arch>)');
  const server = path.resolve(runtime, 'server');
  const node = path.resolve(runtime, process.platform === 'win32' ? 'node/node.exe' : 'node/bin/node');
  assert(fs.existsSync(node), `No packaged Node at ${node}`);
  const engineBuilds = path.join(fs.realpathSync(path.join(server, 'node_modules/onnxruntime-node')), 'bin/napi-v6');

  const platform = localEnginePlatform();
  if (!platform.supported) {
    assert.deepEqual(fs.existsSync(engineBuilds) ? fs.readdirSync(engineBuilds) : [], [], 'Packaging keeps no engine build where none runs');
    assert.match(platform.unavailable ?? '', /Intel Macs/);
    console.info(`Search by meaning: not available here, as expected. ${platform.unavailable}`);
    return;
  }
  // Packaging kept exactly this platform's build.
  assert.deepEqual(fs.readdirSync(engineBuilds), [process.platform]);
  assert.deepEqual(fs.readdirSync(path.join(engineBuilds, process.platform)), [process.arch]);

  const fixtures = path.resolve(process.env.RI_SEARCH_MODEL_FIXTURE ?? path.join(os.tmpdir(), 'ri-search-models'));
  // The child resolves onnxruntime and the tokenizer from the packaged server.
  process.env.RI_RUNTIME_REPO = server;
  for (const id of LOCAL_MODEL_IDS) await check(LOCAL_MODELS[id], path.join(fixtures, localModelFolder(LOCAL_MODELS[id])), node);
}

async function check(model: LocalModel, dir: string, node: string) {
  fs.mkdirSync(dir, { recursive: true });
  for (const spec of model.files) {
    if (await verifyModelFile(path.join(dir, spec.name), spec)) continue;
    console.info(`Downloading ${model.label} ${spec.name} (${(spec.size / 1024 ** 2).toFixed(0)} MB)`);
    await downloadModelFile({ directory: dir, spec, url: localModelUrl(model, spec), signal: AbortSignal.timeout(20 * 60_000), progress: () => {} });
  }
  const engine = new LocalEmbeddingEngine(model, dir, { node, idleMs: 1000 });
  try {
    let started = performance.now();
    const [query] = await engine.embed([`${model.queryPrefix}Which planet is known as the Red Planet?`], 'query');
    const load = performance.now() - started;
    assert.equal(query.length, model.dimensions, `${model.label} vector size`);
    const documents = await engine.embed([
      'Venus is often called Earth’s twin because of its similar size and proximity.',
      'Mars, known for its reddish appearance, is often referred to as the Red Planet.',
      'Jupiter, the largest planet in our solar system, has a prominent red spot.',
    ].map((text) => model.documentPrefix + text), 'document');
    const scores = documents.map((vector) => vector.reduce((sum, value, index) => sum + value * query[index], 0));
    assert.equal(scores.indexOf(Math.max(...scores)), 1, `${model.label}: Mars should rank first: ${scores.map((score) => score.toFixed(3)).join(' ')}`);
    started = performance.now();
    await engine.embed([`${model.queryPrefix}dentist appointment`], 'query');
    const warm = performance.now() - started;
    // The model's full length, truncated to it.
    const [long] = await engine.embed([model.documentPrefix + 'notes from the planning meeting '.repeat(2000)], 'document');
    assert.equal(long.length, model.dimensions);
    console.info(`${model.label}: ready on ${process.platform}/${process.arch}. Load and first query ${load.toFixed(0)} ms, next query ${warm.toFixed(0)} ms, scores ${scores.map((score) => score.toFixed(3)).join(' ')}`);
  } finally {
    engine.stop();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

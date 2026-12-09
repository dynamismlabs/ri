/**
 * Search by meaning in a packaged runtime, on this platform: the release's own
 * Node loads the release's own onnxruntime build (the one packaging kept) and
 * the tokenizer, and runs one real pinned model for each kind of pooling and
 * input, checked against reference scores (docs/search.md).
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
import { LOCAL_MODELS, localEnginePlatform, localModelFolder, localModelUrl, type LocalModel, type LocalModelId } from '../src/lib/embeddings/local/model';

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
  for (const [id, expected] of Object.entries(SMOKE)) await check(LOCAL_MODELS[id as LocalModelId], path.join(fixtures, localModelFolder(LOCAL_MODELS[id as LocalModelId])), node, expected);
}

/**
 * One model for each way the engine feeds and pools a graph: pooled in the
 * graph (EmbeddingGemma), with empty media inputs (EmbeddingGemma 2), averaged
 * with segment ids (Nomic), first token with segment ids (BGE Small), first
 * token without (Granite 97M). Every model in the list runs one of these ways,
 * and all of them run in the engine's real-model test. Qwen3's last-token path
 * (1.1 GB) is left to that test. The scores are Venus, Mars and Jupiter for
 * "the Red Planet", measured on an Apple-chip Mac: 8-bit models vary a few hundredths between
 * runs, and an engine build whose 8-bit math goes wrong moves them by far more.
 */
const SMOKE: Partial<Record<LocalModelId, [number, number, number]>> = {
  'embeddinggemma': [0.334, 0.642, 0.518],
  'embeddinggemma-2': [0.676, 0.853, 0.747],
  'nomic-embed': [0.669, 0.848, 0.810],
  'bge-small': [0.562, 0.798, 0.739],
  'granite-97m-multilingual': [0.842, 0.938, 0.907],
};

async function check(model: LocalModel, dir: string, node: string, expected: [number, number, number]) {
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
    scores.forEach((score, index) => assert(Math.abs(score - expected[index]) < 0.08, `${model.label}: scores ${scores.map((value) => value.toFixed(3)).join(' ')} differ from the reference ${expected.join(' ')}`));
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

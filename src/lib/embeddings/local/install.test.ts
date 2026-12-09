import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalModelInstaller, localModelInstalled, localModelPaths, removeLocalModelsExcept, searchModelsRoot } from './install';
import { LOCAL_MODELS, localEnginePlatform, type LocalModel } from './model';

/** A stand-in model of two small files, with their real hashes. */
const content: Record<string, string> = { 'model_quantized.onnx': 'graph', 'tokenizer.json': '{"tokens":true}' };
function model(id: LocalModel['id'] = 'bge-small'): LocalModel {
  const files = Object.entries(content).map(([name, text]) => ({ name, path: `onnx/${name}`, size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') }));
  return { ...LOCAL_MODELS[id], files };
}
const supported = { supported: true };

let work: string;
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-search-model-'));
  vi.stubEnv('RI_WORK_DIR', work);
  // desktop.yml turns downloads off for every step. These tests download from a stand-in.
  vi.stubEnv('RI_SEARCH_MODEL_DOWNLOAD', '');
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(work, { recursive: true, force: true }); });

function fetcher(override: Record<string, string> = {}) {
  return vi.fn(async (url: string | URL | Request) => {
    const name = String(url).split('/').at(-1)!;
    const body = override[name] ?? content[name];
    return new Response(body, { status: 200, headers: { 'content-length': String(Buffer.byteLength(body)) } });
  }) as unknown as typeof fetch;
}

describe('the local model installer', () => {
  it('downloads each pinned file from the pinned revision, checks it, and marks the model installed', async () => {
    const fetch = fetcher();
    const bge = model();
    const installer = new LocalModelInstaller(bge, supported, fetch);
    expect(installer.status().phase).toBe('not-installed');
    await installer.install();
    expect(localModelInstalled(bge)).toBe(true);
    expect(installer.status()).toMatchObject({ phase: 'installed', downloadedBytes: installer.status().totalBytes });
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
      'https://huggingface.co/Xenova/bge-small-en-v1.5/resolve/ea104dacec62c0de699686887e3f920caeb4f3e3/onnx/model_quantized.onnx',
      'https://huggingface.co/Xenova/bge-small-en-v1.5/resolve/ea104dacec62c0de699686887e3f920caeb4f3e3/onnx/tokenizer.json',
    ]);
    expect(localModelPaths(bge).model).toBe(path.join(work, 'search-model', 'bge-small-ea104da'));
    expect(fs.readFileSync(path.join(localModelPaths(bge).model, 'tokenizer.json'), 'utf8')).toBe(content['tokenizer.json']);
    // Installed: a second call downloads nothing.
    await installer.install();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('refuses a file that doesn’t match its hash, keeps keyword search, and installs on the next try', async () => {
    const bge = model();
    const tampered = new LocalModelInstaller(bge, supported, fetcher({ 'tokenizer.json': '{"tokens":fals}' }));
    await expect(tampered.install()).rejects.toThrow(/checksum/);
    expect(tampered.status()).toMatchObject({ phase: 'error', error: expect.stringMatching(/checksum/) });
    expect(localModelInstalled(bge)).toBe(false);
    const fetch = fetcher();
    await new LocalModelInstaller(bge, supported, fetch).install();
    expect(localModelInstalled(bge)).toBe(true);
    // The good first file was kept from the failed attempt.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never downloads where the engine can’t run, or where downloading is turned off', async () => {
    const fetch = fetcher();
    const intel = new LocalModelInstaller(model(), localEnginePlatform('darwin', 'x64'), fetch);
    expect(intel.status()).toMatchObject({ phase: 'unsupported', unavailable: expect.stringContaining('Intel Macs') });
    await expect(intel.install()).rejects.toThrow('Intel Macs');
    vi.stubEnv('RI_SEARCH_MODEL_DOWNLOAD', 'off');
    await expect(new LocalModelInstaller(model(), supported, fetch).install()).rejects.toThrow('turned off');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps only the model in use on disk', async () => {
    const bge = model('bge-small');
    const nomic = model('nomic-embed');
    await new LocalModelInstaller(bge, supported, fetcher()).install();
    await new LocalModelInstaller(nomic, supported, fetcher()).install();
    fs.mkdirSync(`${localModelPaths(bge).model}.staging`);
    await removeLocalModelsExcept(nomic);
    expect(fs.readdirSync(searchModelsRoot())).toEqual(['nomic-embed-e9b6763']);
    await removeLocalModelsExcept(null);
    expect(fs.readdirSync(searchModelsRoot())).toEqual([]);
    expect(localModelInstalled(nomic)).toBe(false);
  });

  it('downloads a model again when it was removed after being installed', async () => {
    const bge = model('bge-small');
    const fetch = fetcher();
    const installer = new LocalModelInstaller(bge, supported, fetch);
    await installer.install();
    // Another model was chosen, so this one's files went.
    await removeLocalModelsExcept(null);
    expect(installer.status().phase).toBe('not-installed');
    await installer.install();
    expect(localModelInstalled(bge)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('knows which computers the engine runs on', () => {
    expect(localEnginePlatform('darwin', 'arm64').supported).toBe(true);
    expect(localEnginePlatform('darwin', 'x64')).toMatchObject({ supported: false, unavailable: expect.stringContaining('Intel Macs') });
    for (const [platform, arch] of [['linux', 'x64'], ['linux', 'arm64'], ['win32', 'x64'], ['win32', 'arm64']]) expect(localEnginePlatform(platform, arch).supported).toBe(true);
    expect(localEnginePlatform('freebsd', 'x64').supported).toBe(false);
  });

  it('pins every model to a revision and hashes, each with its own vector space', () => {
    const spaces = new Set<string>();
    for (const local of Object.values(LOCAL_MODELS)) {
      expect(local.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(local.files.map((file) => file.name)).toEqual(expect.arrayContaining([local.modelFile, 'tokenizer.json', 'tokenizer_config.json']));
      for (const file of local.files) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(local.space).toContain(local.revision.slice(0, 7));
      spaces.add(local.space);
    }
    expect(spaces.size).toBe(Object.keys(LOCAL_MODELS).length);
  });
});

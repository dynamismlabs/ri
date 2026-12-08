import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Two small files stand in for the 210 MB model, with their real hashes.
const files = vi.hoisted(() => {
  const content = { 'model_q4.onnx': 'graph', 'tokenizer.json': '{"tokens":true}' } as Record<string, string>;
  return { content };
});
vi.mock('./model', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./model')>();
  const { createHash: hash } = await import('node:crypto');
  const specs = Object.entries(files.content).map(([name, text]) => ({ name, path: name, size: Buffer.byteLength(text), sha256: hash('sha256').update(text).digest('hex') }));
  return { ...actual, LOCAL_MODEL_FILES: specs, LOCAL_MODEL_BYTES: specs.reduce((sum, spec) => sum + spec.size, 0) };
});

let work: string;
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-search-model-'));
  vi.stubEnv('RI_WORK_DIR', work);
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(work, { recursive: true, force: true }); });

function fetcher(override: Record<string, string> = {}) {
  return vi.fn(async (url: string | URL | Request) => {
    const name = String(url).split('/').at(-1)!;
    const body = override[name] ?? files.content[name];
    return new Response(body, { status: 200, headers: { 'content-length': String(Buffer.byteLength(body)) } });
  }) as unknown as typeof fetch;
}

describe('the local model installer', () => {
  it('downloads each pinned file from the pinned revision, checks it, and marks the model installed', async () => {
    const { LocalModelInstaller, localModelInstalled, localModelPaths } = await import('./install');
    const fetch = fetcher();
    const installer = new LocalModelInstaller({ supported: true }, fetch);
    expect(installer.status().phase).toBe('not-installed');
    await installer.install();
    expect(localModelInstalled()).toBe(true);
    expect(installer.status()).toMatchObject({ phase: 'installed', downloadedBytes: installer.status().totalBytes });
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/^https:\/\/huggingface\.co\/onnx-community\/embeddinggemma-300m-ONNX\/resolve\/5090578d9565bb06545b4552f76e6bc2c93e4a66\/model_q4\.onnx$/),
      expect.stringMatching(/\/tokenizer\.json$/),
    ]);
    expect(fs.readFileSync(path.join(localModelPaths().model, 'tokenizer.json'), 'utf8')).toBe(files.content['tokenizer.json']);
    // Installed: a second call downloads nothing.
    await installer.install();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('refuses a file that doesn’t match its hash, keeps keyword search, and installs on the next try', async () => {
    const { LocalModelInstaller, localModelInstalled } = await import('./install');
    const tampered = new LocalModelInstaller({ supported: true }, fetcher({ 'tokenizer.json': '{"tokens":fals}' }));
    await expect(tampered.install()).rejects.toThrow(/checksum/);
    expect(tampered.status()).toMatchObject({ phase: 'error', error: expect.stringMatching(/checksum/) });
    expect(localModelInstalled()).toBe(false);
    const fetch = fetcher();
    await new LocalModelInstaller({ supported: true }, fetch).install();
    expect(localModelInstalled()).toBe(true);
    // The good first file was kept from the failed attempt.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never downloads where the engine can’t run, or where downloading is turned off', async () => {
    const { LocalModelInstaller } = await import('./install');
    const fetch = fetcher();
    const intel = new LocalModelInstaller({ supported: false, unavailable: 'Search by meaning can’t run on this Mac. Its engine has no build for Intel Macs.' }, fetch);
    expect(intel.status()).toMatchObject({ phase: 'unsupported', unavailable: expect.stringContaining('Intel Macs') });
    await expect(intel.install()).rejects.toThrow('Intel Macs');
    vi.stubEnv('RI_SEARCH_MODEL_DOWNLOAD', 'off');
    await expect(new LocalModelInstaller({ supported: true }, fetch).install()).rejects.toThrow('turned off');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('removes the model and any partial download', async () => {
    const { LocalModelInstaller, localModelInstalled, localModelPaths } = await import('./install');
    const installer = new LocalModelInstaller({ supported: true }, fetcher());
    await installer.install();
    await installer.remove();
    expect(localModelInstalled()).toBe(false);
    expect(fs.existsSync(localModelPaths().root)).toBe(false);
    expect(installer.status().phase).toBe('not-installed');
  });

  it('knows which computers the engine runs on', async () => {
    const { localEnginePlatform } = await import('./model');
    expect(localEnginePlatform('darwin', 'arm64').supported).toBe(true);
    expect(localEnginePlatform('darwin', 'x64')).toMatchObject({ supported: false, unavailable: expect.stringContaining('Intel Macs') });
    for (const target of [['linux', 'x64'], ['linux', 'arm64'], ['win32', 'x64'], ['win32', 'arm64']]) expect(localEnginePlatform(target[0], target[1]).supported).toBe(true);
    expect(localEnginePlatform('freebsd', 'x64').supported).toBe(false);
  });
});

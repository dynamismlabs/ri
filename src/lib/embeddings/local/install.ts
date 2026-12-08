/**
 * Puts the local search model on the computer, by itself.
 *
 * A personal Home downloads it in the background on its first start, with
 * nothing to click: about 210 MB, resumable, each file checked against its
 * pinned SHA-256 before it's used. It lives in the Home's work folder, which
 * backups skip. Until it's ready, and wherever it can't run, search uses
 * keywords (docs/search.md).
 */
import fs from 'node:fs';
import path from 'node:path';
import { getAppRoot, getTestAppRoot, getWorkDir } from '@/lib/config/paths';
import { atomicWriteFile } from '@/lib/config/atomic-file';
import { downloadModelFile, verifyModelFile } from '@/lib/stt/managed/download';
import { LOCAL_MODEL_BYTES, LOCAL_MODEL_FILES, LOCAL_MODEL_REVISION, localEnginePlatform, localModelUrl } from './model';

export type LocalModelPhase = 'unsupported' | 'not-installed' | 'downloading' | 'verifying' | 'installed' | 'error';
export interface LocalModelStatus {
  phase: LocalModelPhase;
  downloadedBytes: number;
  totalBytes: number;
  error?: string;
  /** Why this computer can't run the model. Only when `phase` is unsupported. */
  unavailable?: string;
}

/** Room for the model, its partial download and some to spare. */
const FREE_SPACE_NEEDED = LOCAL_MODEL_BYTES + 256 * 1024 ** 2;

export function localModelPaths() {
  const root = path.join(/* turbopackIgnore: true */ getWorkDir(), 'search-model');
  return {
    root,
    model: path.join(/* turbopackIgnore: true */ root, LOCAL_MODEL_REVISION),
    staging: path.join(/* turbopackIgnore: true */ root, `${LOCAL_MODEL_REVISION}.staging`),
  };
}

/**
 * Whether this Home downloads the model by itself. Not where
 * `RI_SEARCH_MODEL_DOWNLOAD=off` (test fixtures that start many short-lived
 * Homes), and not in the test Home, which every smoke run wipes. Search uses
 * keywords there.
 */
export function localModelDownloadAllowed(): boolean {
  if (process.env.RI_SEARCH_MODEL_DOWNLOAD === 'off') return false;
  return path.resolve(/* turbopackIgnore: true */ getAppRoot()) !== path.resolve(/* turbopackIgnore: true */ getTestAppRoot());
}

export function localModelInstalled(): boolean {
  return fs.existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ localModelPaths().model, 'verified.json'));
}

export class LocalModelInstaller {
  private phase: LocalModelPhase = 'not-installed';
  private downloaded = 0;
  private error?: string;
  private operation?: Promise<void>;
  private abort?: AbortController;

  constructor(
    private readonly platform = localEnginePlatform(),
    private readonly fetcher?: typeof fetch,
  ) {}

  status(): LocalModelStatus {
    if (!this.platform.supported) return { phase: 'unsupported', downloadedBytes: 0, totalBytes: LOCAL_MODEL_BYTES, unavailable: this.platform.unavailable };
    const installed = !this.operation && localModelInstalled();
    return {
      phase: installed ? 'installed' : this.phase,
      downloadedBytes: installed ? LOCAL_MODEL_BYTES : this.downloaded,
      totalBytes: LOCAL_MODEL_BYTES,
      ...(this.error && !installed ? { error: this.error } : {}),
    };
  }

  /** Download and check the model unless it's there. Resolves when it's ready, or with the failure. */
  install(): Promise<void> {
    if (!this.platform.supported) return Promise.reject(new Error(this.platform.unavailable));
    if (localModelInstalled()) return Promise.resolve();
    if (this.operation) return this.operation;
    if (!localModelDownloadAllowed()) return Promise.reject(new Error('Downloading the search model is turned off here (RI_SEARCH_MODEL_DOWNLOAD=off).'));
    this.abort = new AbortController();
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(60 * 60_000)]);
    this.phase = 'downloading';
    this.error = undefined;
    this.downloaded = 0;
    this.operation = this.installFiles(signal).then(
      () => { this.phase = 'installed'; },
      (error: unknown) => {
        this.phase = 'error';
        this.error = error instanceof Error ? error.message : String(error);
        throw error;
      },
    ).finally(() => { this.operation = undefined; this.abort = undefined; });
    return this.operation;
  }

  /** Stop a download in progress. The finished files are kept for the next try. */
  async cancel(): Promise<void> {
    this.abort?.abort();
    await this.operation?.catch(() => {});
  }

  /** Remove the model and any partial download, when another provider makes it unneeded. */
  async remove(): Promise<void> {
    await this.cancel();
    await fs.promises.rm(localModelPaths().root, { recursive: true, force: true });
    this.phase = 'not-installed';
    this.downloaded = 0;
    this.error = undefined;
  }

  private async installFiles(signal: AbortSignal): Promise<void> {
    const paths = localModelPaths();
    fs.mkdirSync(paths.staging, { recursive: true, mode: 0o700 });
    const space = fs.statfsSync(/* turbopackIgnore: true */ paths.root);
    if (space.bavail * space.bsize < FREE_SPACE_NEEDED) {
      throw new Error(`Search by meaning needs ${Math.ceil(FREE_SPACE_NEEDED / 1024 ** 2)} MB of free disk space.`);
    }
    let completed = 0;
    for (const spec of LOCAL_MODEL_FILES) {
      signal.throwIfAborted();
      await downloadModelFile({
        directory: paths.staging, spec, url: localModelUrl(spec), signal, fetcher: this.fetcher,
        progress: (bytes) => { this.downloaded = completed + bytes; },
      });
      completed += spec.size;
    }
    this.phase = 'verifying';
    for (const spec of LOCAL_MODEL_FILES) {
      if (!(await verifyModelFile(path.join(/* turbopackIgnore: true */ paths.staging, spec.name), spec))) {
        throw new Error(`The search model's ${spec.name} didn't match its checksum.`);
      }
    }
    signal.throwIfAborted();
    atomicWriteFile(path.join(/* turbopackIgnore: true */ paths.staging, 'verified.json'), JSON.stringify({ revision: LOCAL_MODEL_REVISION, verifiedAt: new Date().toISOString() }));
    await fs.promises.rm(paths.model, { recursive: true, force: true });
    await fs.promises.rename(paths.staging, paths.model);
    // Revisions an older Ri pinned are no longer read.
    for (const entry of await fs.promises.readdir(/* turbopackIgnore: true */ paths.root)) {
      if (entry !== LOCAL_MODEL_REVISION) await fs.promises.rm(path.join(/* turbopackIgnore: true */ paths.root, entry), { recursive: true, force: true });
    }
  }
}

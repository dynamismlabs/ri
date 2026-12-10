/**
 * Puts a local search model on the computer, by itself.
 *
 * A personal Home downloads the chosen model (EmbeddingGemma unless the
 * person picked another) in the background on its first start, with nothing
 * to click: resumable, each file checked against its pinned SHA-256 before
 * it's used. Models live in the Home's work folder, which backups skip, and
 * only the one in use is kept. Until it's ready, and wherever it can't run,
 * search uses keywords (docs/search.md).
 */
import fs from 'node:fs';
import path from 'node:path';
import { getAppRoot, getTestAppRoot, getWorkDir } from '@/lib/config/paths';
import { atomicWriteFile } from '@/lib/config/atomic-file';
import { downloadModelFile, verifyModelFile } from '@/lib/stt/managed/download';
import { localEnginePlatform, localModelBytes, localModelFolder, localModelUrl, type LocalModel } from './model';

export type LocalModelPhase = 'unsupported' | 'not-installed' | 'downloading' | 'verifying' | 'installed' | 'error';
export interface LocalModelStatus {
  phase: LocalModelPhase;
  downloadedBytes: number;
  totalBytes: number;
  error?: string;
  /** Why this computer can't run local models. Only when `phase` is unsupported. */
  unavailable?: string;
}

/** Room for the model, its partial download and some to spare. */
const SPARE = 256 * 1024 ** 2;

export function searchModelsRoot(): string {
  return path.join(/* turbopackIgnore: true */ getWorkDir(), 'search-model');
}

export function localModelPaths(model: LocalModel) {
  const root = searchModelsRoot();
  const folder = localModelFolder(model);
  return {
    root,
    model: path.join(/* turbopackIgnore: true */ root, folder),
    staging: path.join(/* turbopackIgnore: true */ root, `${folder}.staging`),
  };
}

/**
 * Whether this Home downloads models by itself. Not where
 * `RI_SEARCH_MODEL_DOWNLOAD=off` (test fixtures that start many short-lived
 * Homes), and not in the test Home, which every smoke run wipes. Search uses
 * keywords there.
 */
export function localModelDownloadAllowed(): boolean {
  if (process.env.RI_SEARCH_MODEL_DOWNLOAD === 'off') return false;
  return path.resolve(/* turbopackIgnore: true */ getAppRoot()) !== path.resolve(/* turbopackIgnore: true */ getTestAppRoot());
}

export function localModelInstalled(model: LocalModel): boolean {
  return fs.existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ localModelPaths(model).model, 'verified.json'));
}

export class LocalModelInstaller {
  private phase: LocalModelPhase = 'not-installed';
  private downloaded = 0;
  private error?: string;
  private operation?: Promise<void>;
  private abort?: AbortController;

  constructor(
    readonly model: LocalModel,
    private readonly platform = localEnginePlatform(),
    private readonly fetcher?: typeof fetch,
  ) {}

  status(): LocalModelStatus {
    const totalBytes = localModelBytes(this.model);
    if (!this.platform.supported) return { phase: 'unsupported', downloadedBytes: 0, totalBytes, unavailable: this.platform.unavailable };
    const installed = !this.operation && localModelInstalled(this.model);
    // The disk decides: a model removed since it was installed (another was
    // chosen) is not installed, whatever this installer last did.
    const phase = installed ? 'installed' : this.phase === 'installed' ? 'not-installed' : this.phase;
    return {
      phase,
      downloadedBytes: installed ? totalBytes : this.downloaded,
      totalBytes,
      ...(this.error && !installed ? { error: this.error } : {}),
    };
  }

  /** Download and check the model unless it's there. Resolves when it's ready, or with the failure. */
  install(): Promise<void> {
    if (!this.platform.supported) return Promise.reject(new Error(this.platform.unavailable));
    if (localModelInstalled(this.model)) return Promise.resolve();
    if (this.operation) return this.operation;
    if (!localModelDownloadAllowed()) return Promise.reject(new Error('Downloading search models is turned off here (RI_SEARCH_MODEL_DOWNLOAD=off).'));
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

  private async installFiles(signal: AbortSignal): Promise<void> {
    const paths = localModelPaths(this.model);
    fs.mkdirSync(paths.staging, { recursive: true, mode: 0o700 });
    const space = fs.statfsSync(/* turbopackIgnore: true */ paths.root);
    const needed = localModelBytes(this.model) + SPARE;
    if (space.bavail * space.bsize < needed) {
      throw new Error(`${this.model.label} needs ${Math.ceil(needed / 1024 ** 2)} MB of free disk space.`);
    }
    let completed = 0;
    for (const spec of this.model.files) {
      signal.throwIfAborted();
      await downloadModelFile({
        directory: paths.staging, spec, url: localModelUrl(this.model, spec), signal, fetcher: this.fetcher,
        progress: (bytes) => { this.downloaded = completed + bytes; },
      });
      completed += spec.size;
    }
    this.phase = 'verifying';
    for (const spec of this.model.files) {
      if (!(await verifyModelFile(path.join(/* turbopackIgnore: true */ paths.staging, spec.name), spec))) {
        throw new Error(`The search model's ${spec.name} didn't match its checksum.`);
      }
    }
    signal.throwIfAborted();
    atomicWriteFile(path.join(/* turbopackIgnore: true */ paths.staging, 'verified.json'), JSON.stringify({ model: this.model.id, revision: this.model.revision, verifiedAt: new Date().toISOString() }));
    await fs.promises.rm(paths.model, { recursive: true, force: true });
    await fs.promises.rename(paths.staging, paths.model);
  }
}

/**
 * Remove every downloaded model but `keep` (none: remove them all), with any
 * partial downloads. Only the model in use stays on disk.
 */
export async function removeLocalModelsExcept(keep: LocalModel | null): Promise<void> {
  const root = searchModelsRoot();
  let entries: string[];
  try { entries = await fs.promises.readdir(/* turbopackIgnore: true */ root); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  const kept = keep ? localModelFolder(keep) : null;
  for (const entry of entries) {
    if (entry === kept || (kept && entry === `${kept}.staging`)) continue;
    await fs.promises.rm(path.join(/* turbopackIgnore: true */ root, entry), { recursive: true, force: true });
  }
}

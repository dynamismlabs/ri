/**
 * The embedding model Ri runs on the computer (docs/search.md).
 *
 * EmbeddingGemma 300M, 4-bit, from the ONNX build Hugging Face publishes for
 * it. Pinned to one revision and checked file by file, never a moving branch.
 * Its vectors are what every Home's search compares, so changing anything here
 * (revision, file, precision) is a new model: give it a new `LOCAL_MODEL_ID`
 * and each Home re-indexes itself on its next start.
 */
import type { ModelFile } from '@/lib/stt/managed/model';

export const LOCAL_MODEL_REVISION = '5090578d9565bb06545b4552f76e6bc2c93e4a66';
const REPOSITORY = 'onnx-community/embeddinggemma-300m-ONNX';

/** Names the vectors this model makes. Stored with them, so a change re-indexes. */
export const LOCAL_MODEL_ID = `local:embeddinggemma-300m-q4@${LOCAL_MODEL_REVISION.slice(0, 7)}`;
export const LOCAL_MODEL_LABEL = 'EmbeddingGemma 300M';
export const LOCAL_MODEL_DIMENSIONS = 768;
/** The model reads at most this many tokens of a record, its start and end markers included. */
export const LOCAL_MODEL_MAX_TOKENS = 2048;

/** The prompts the model was trained with (its model card's "search result" task). */
export const LOCAL_QUERY_PREFIX = 'task: search result | query: ';
export const LOCAL_DOCUMENT_PREFIX = 'title: none | text: ';

/** Saved flat in one folder: the model file names its weights file by that name, beside it. */
export const LOCAL_MODEL_FILES: readonly (ModelFile & { path: string })[] = [
  { name: 'model_q4.onnx', path: 'onnx/model_q4.onnx', size: 519_322, sha256: 'ad1dfee81a70f7944b9b9d1cc6e48075b832881cf33fab2f2b248be78f3f0043' },
  { name: 'model_q4.onnx_data', path: 'onnx/model_q4.onnx_data', size: 196_725_760, sha256: '599962c3143b040de2dd05e5975be3e9091dd067cacc6a8f7186e3203bab9e02' },
  { name: 'tokenizer.json', path: 'tokenizer.json', size: 20_323_312, sha256: '4dda02faaf32bc91031dc8c88457ac272b00c1016cc679757d1c441b248b9c47' },
  { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 1_156_830, sha256: '3ca953eea6c3c9fcda9cf3df22949ff18b216f7c74bd6459230f3f1013953f3a' },
];
export const LOCAL_MODEL_BYTES = LOCAL_MODEL_FILES.reduce((sum, file) => sum + file.size, 0);

export const localModelUrl = (file: { path: string }) =>
  `https://huggingface.co/${REPOSITORY}/resolve/${LOCAL_MODEL_REVISION}/${file.path}`;
export const LOCAL_MODEL_PAGE = `https://huggingface.co/${REPOSITORY}`;
export const LOCAL_MODEL_TERMS = 'https://ai.google.dev/gemma/terms';

/**
 * Whether this computer can run the model, and why not. The engine
 * (onnxruntime) publishes builds for Apple-chip Macs, Windows and Linux on
 * x64 and arm64, and none for Intel Macs. There search uses keywords, or
 * another provider (Settings, Search).
 */
export function localEnginePlatform(platform: string = process.platform, arch: string = process.arch): { supported: boolean; unavailable?: string } {
  if (platform === 'darwin' && arch === 'x64') return { supported: false, unavailable: 'Search by meaning can’t run on this Mac. Its engine has no build for Intel Macs.' };
  if (!['darwin', 'linux', 'win32'].includes(platform) || !['arm64', 'x64'].includes(arch)) return { supported: false, unavailable: 'Search by meaning can’t run on this computer.' };
  return { supported: true };
}

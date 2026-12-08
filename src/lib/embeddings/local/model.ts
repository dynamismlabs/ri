/**
 * The embedding models Ri can run on the computer (docs/search.md).
 *
 * Each is an ONNX build from Hugging Face, pinned to one revision and checked
 * file by file, never a moving branch. Their vectors are what a Home's search
 * compares, so changing anything about one (revision, file, precision,
 * pooling, prompts) makes it a new model: change its `space` and each Home
 * using it re-indexes on its next start.
 *
 * Measured on an Apple-chip Mac Mini (2026-12-08), with a check that a short
 * title finds its own task among 150 real ones:
 *
 * | Model          | Download | Query  | Record   | Memory  | Check |
 * | EmbeddingGemma | 210 MB   | 8 ms   | ~60 ms   | ~700 MB | 38/40 |
 * | Nomic Embed    | 140 MB   | 4 ms   | 36 ms    | ~340 MB | 40/40 |
 * | BGE Small      | 35 MB    | 1 ms   | 10 ms    | ~180 MB | 38/40 |
 */
import type { ModelFile } from '@/lib/stt/managed/model';

export type LocalModelId = 'embeddinggemma' | 'nomic-embed' | 'bge-small';

export interface LocalModel {
  id: LocalModelId;
  /** For people: the model's name. */
  label: string;
  maker: string;
  /** For people: who it's for, in one sentence. */
  summary: string;
  repository: string;
  revision: string;
  /** Saved flat in one folder (a model's weights file is named relative to it). */
  files: readonly (ModelFile & { path: string })[];
  /** The ONNX graph among `files`. */
  modelFile: string;
  dimensions: number;
  /** Tokens of a record the model reads, its start and end markers included. */
  maxTokens: number;
  /**
   * How the graph's output becomes one vector: `sentence` when the graph
   * pools itself (a `sentence_embedding` output), else from `last_hidden_state`
   * by the first token (`cls`) or the average of all of them (`mean`).
   */
  pooling: 'sentence' | 'cls' | 'mean';
  /** The prompts the model was trained with. */
  queryPrefix: string;
  documentPrefix: string;
  englishOnly: boolean;
  /** About how much memory it holds while loaded, in MB. */
  memory: number;
  license: { name: string; url: string };
  /** Names the vectors it makes. Stored with them, so a change re-indexes. */
  space: string;
}

const bytes = (files: LocalModel['files']) => files.reduce((sum, file) => sum + file.size, 0);

export const LOCAL_MODELS: Record<LocalModelId, LocalModel> = {
  embeddinggemma: {
    id: 'embeddinggemma',
    label: 'EmbeddingGemma 300M',
    maker: 'Google',
    summary: 'Reads over 100 languages. The best all-round choice.',
    repository: 'onnx-community/embeddinggemma-300m-ONNX',
    revision: '5090578d9565bb06545b4552f76e6bc2c93e4a66',
    files: [
      { name: 'model_q4.onnx', path: 'onnx/model_q4.onnx', size: 519_322, sha256: 'ad1dfee81a70f7944b9b9d1cc6e48075b832881cf33fab2f2b248be78f3f0043' },
      { name: 'model_q4.onnx_data', path: 'onnx/model_q4.onnx_data', size: 196_725_760, sha256: '599962c3143b040de2dd05e5975be3e9091dd067cacc6a8f7186e3203bab9e02' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 20_323_312, sha256: '4dda02faaf32bc91031dc8c88457ac272b00c1016cc679757d1c441b248b9c47' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 1_156_830, sha256: '3ca953eea6c3c9fcda9cf3df22949ff18b216f7c74bd6459230f3f1013953f3a' },
    ],
    modelFile: 'model_q4.onnx',
    dimensions: 768,
    maxTokens: 2048,
    pooling: 'sentence',
    queryPrefix: 'task: search result | query: ',
    documentPrefix: 'title: none | text: ',
    englishOnly: false,
    memory: 700,
    license: { name: 'Gemma Terms of Use', url: 'https://ai.google.dev/gemma/terms' },
    space: 'local:embeddinggemma-300m-q4@5090578',
  },
  'nomic-embed': {
    id: 'nomic-embed',
    label: 'Nomic Embed Text v1.5',
    maker: 'Nomic',
    summary: 'English only. Faster and lighter, and very good at finding the right record.',
    repository: 'nomic-ai/nomic-embed-text-v1.5',
    revision: 'e9b6763023c676ca8431644204f50c2b100d9aab',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 137_296_292, sha256: 'b4342336debaea79de872370664b0aaeb67dea4605513d00ee236ea871a81f27' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 711_396, sha256: 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 1_191, sha256: 'd7e0000bcc80134debd2222220427e6bf5fa20a669f40a0d0d1409cc18e0a9bc' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 768,
    // It can read 8,192, but a record that long takes 20 s, and a search
    // waiting behind it would too. 2,048 keeps every wait under a second.
    maxTokens: 2048,
    pooling: 'mean',
    queryPrefix: 'search_query: ',
    documentPrefix: 'search_document: ',
    englishOnly: true,
    memory: 340,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/nomic-ai/nomic-embed-text-v1.5' },
    space: 'local:nomic-embed-text-v1.5-int8@e9b6763',
  },
  'bge-small': {
    id: 'bge-small',
    label: 'BGE Small',
    maker: 'BAAI',
    summary: 'English only. The lightest, for older computers. Reads the first 400 or so words of each record.',
    repository: 'Xenova/bge-small-en-v1.5',
    revision: 'ea104dacec62c0de699686887e3f920caeb4f3e3',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 34_014_426, sha256: '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 711_396, sha256: 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 366, sha256: '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 384,
    maxTokens: 512,
    pooling: 'cls',
    queryPrefix: 'Represent this sentence for searching relevant passages: ',
    documentPrefix: '',
    englishOnly: true,
    memory: 180,
    license: { name: 'MIT', url: 'https://huggingface.co/BAAI/bge-small-en-v1.5' },
    space: 'local:bge-small-en-v1.5-int8@ea104da',
  },
};

export const LOCAL_MODEL_IDS = Object.keys(LOCAL_MODELS) as LocalModelId[];
export const DEFAULT_LOCAL_MODEL: LocalModelId = 'embeddinggemma';
/** A new Home's vector table is made at the default model's size. */
export const DEFAULT_LOCAL_DIMENSIONS = LOCAL_MODELS[DEFAULT_LOCAL_MODEL].dimensions;

export function isLocalModelId(value: unknown): value is LocalModelId {
  return typeof value === 'string' && value in LOCAL_MODELS;
}

export const localModelBytes = (model: LocalModel) => bytes(model.files);

export const localModelUrl = (model: LocalModel, file: { path: string }) =>
  `https://huggingface.co/${model.repository}/resolve/${model.revision}/${file.path}`;

/** The model's own folder under the search model folder. */
export const localModelFolder = (model: LocalModel) => `${model.id}-${model.revision.slice(0, 7)}`;

/**
 * Whether this computer can run the local models, and why not. The engine
 * (onnxruntime) publishes builds for Apple-chip Macs, Windows and Linux on
 * x64 and arm64, and none for Intel Macs. There search uses keywords, or a
 * service (Settings, Search).
 */
export function localEnginePlatform(platform: string = process.platform, arch: string = process.arch): { supported: boolean; unavailable?: string } {
  if (platform === 'darwin' && arch === 'x64') return { supported: false, unavailable: 'Search by meaning can’t run on this Mac. Its engine has no build for Intel Macs.' };
  if (!['darwin', 'linux', 'win32'].includes(platform) || !['arm64', 'x64'].includes(arch)) return { supported: false, unavailable: 'Search by meaning can’t run on this computer.' };
  return { supported: true };
}

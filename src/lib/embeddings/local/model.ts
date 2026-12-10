/**
 * The embedding models Ri can run on the computer (docs/search.md).
 *
 * Each is an ONNX build from Hugging Face, pinned to one revision and checked
 * file by file, never a moving branch. Their vectors are what a Home's search
 * compares, so changing anything about one (revision, file, precision,
 * pooling, prompts) makes it a new model: change its `space` and each Home
 * using it re-indexes on its next start.
 *
 * Chosen by testing 18 models and builds on the owner's tasks (2026-12-09,
 * M3 Max, 4 threads, docs/search.md): 42 queries that describe one of 400
 * real tasks without its words. Score is mean reciprocal rank in the top 10.
 *
 * | Model                    | Score | Top 5 | Download | Loaded  | Per record |
 * | EmbeddingGemma 300M q4   | 0.823 | 42/42 | 209 MB   | 543 MB  | 164 ms     |
 * | Granite English r2 int8  | 0.774 | 37/42 | 153 MB   | 268 MB  | 157 ms     |
 * | BGE Small int8           | 0.683 | 33/42 | 33 MB    | 194 MB  | 31 ms      |
 *
 * Nothing scored better than EmbeddingGemma: Qwen3 0.6B (full precision or
 * Qdrant's 8-bit build) and Harrier 0.6B tie it at 2 to 5 times the memory and
 * many times slower. onnx-community's 8-bit Qwen3 build is broken (vectors at
 * 0.38 cosine to full precision). EmbeddingGemma 2, Arctic, BGE-M3, Harrier
 * 270M, GTE ModernBERT, Nomic v1.5 and Granite 97M scored lower.
 */
import type { ModelFile } from '@/lib/stt/managed/model';

export type LocalModelId =
  'embeddinggemma' | 'harrier-0.6b' | 'qwen3-0.6b' | 'embeddinggemma-2' | 'granite-english' | 'arctic-l' | 'arctic-m' | 'granite-small-english' | 'harrier-270m' | 'bge-small' | 'nomic-embed' | 'gte-modernbert' | 'bge-m3' | 'granite-97m-multilingual';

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
   * by the first token (`cls`), the last (`last`, decoders like Qwen3) or the
   * average of all of them (`mean`).
   */
  pooling: 'sentence' | 'cls' | 'last' | 'mean';
  /** The prompts the model was trained with. */
  queryPrefix: string;
  documentPrefix: string;
  /** For people: which languages it reads. */
  languages: string;
  /** How often it found the right record in Ri's test on real tasks, 1 to 10 (docs/search.md). Five dots, like Voice. */
  accuracy: number;
  /** How quickly it indexes a record, 1 to 10, from the same test on an M3 Max. Five dots, like Voice. */
  speed: number;
  /** About how much memory it uses at most while indexing, in MB. */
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
    languages: '100+ languages',
    accuracy: 10,
    speed: 7,
    memory: 630,
    license: { name: 'Gemma Terms of Use', url: 'https://ai.google.dev/gemma/terms' },
    space: 'local:embeddinggemma-300m-q4@5090578',
  },  'harrier-0.6b': {
    id: 'harrier-0.6b',
    label: 'Harrier 0.6B',
    maker: 'Microsoft',
    summary: 'As good as EmbeddingGemma, but several times slower and needs about twice the memory.',
    repository: 'onnx-community/harrier-oss-v1-0.6b-ONNX',
    revision: 'e4daffa011e666dcd2ff2a3c6c05084090ac314d',
    files: [
      { name: 'model_q4.onnx', path: 'onnx/model_q4.onnx', size: 389_110, sha256: '4a41218d088c2e31fd6a3953d838d08536a27e98cf987796104a9511f9d9a671' },
      { name: 'model_q4.onnx_data', path: 'onnx/model_q4.onnx_data', size: 398_813_184, sha256: '5dee6d2aecd2657464eb80e833ce79593a94430c3abca3d0c1f5424f0713e59e' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 9_117_473, sha256: '2320ebaed2032c36f5c539cb8531d0642a10024e164f1d81ebbe163b259e3ba5' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 4_650, sha256: 'e1c8a5341a350885510d652a3a303beabf3a76ef745af6c6b4c3f0d815ccfb5c' },
    ],
    modelFile: 'model_q4.onnx',
    dimensions: 1024,
    maxTokens: 2048,
    pooling: 'sentence',
    queryPrefix: 'Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: ',
    documentPrefix: '',
    languages: 'Many languages',
    accuracy: 10,
    speed: 7,
    memory: 1050,
    license: { name: 'MIT', url: 'https://huggingface.co/microsoft/harrier-oss-v1-0.6b' },
    space: 'local:harrier-oss-v1-0.6b-q4@e4daffa',
  },
  'qwen3-0.6b': {
    id: 'qwen3-0.6b',
    label: 'Qwen3 Embedding 0.6B',
    maker: 'Alibaba',
    summary: 'As good as EmbeddingGemma, but needs about 3 GB of memory and is the slowest here.',
    repository: 'Qdrant/Qwen3-Embedding-0.6B-onnx',
    revision: 'af95f2c416ffe9379369ad64f9113e865db6112c',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 1_120_604_114, sha256: 'b39d0623bfc7d2dfc2dcc0d32152c5c5b8d61e9e74679e8222dcce5cf32486b9' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 11_423_705, sha256: 'def76fb086971c7867b829c23a26261e38d9d74e02139253b38aeb9df8b4b50a' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 5_402, sha256: '1c45aaa97b2bec1d2e1ab0df53e1b2ed2f9568b871b25ca56095c0b83a5d4e93' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 1024,
    maxTokens: 2048,
    pooling: 'last',
    queryPrefix: 'Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery:',
    documentPrefix: '',
    languages: '100+ languages',
    accuracy: 10,
    speed: 1,
    memory: 2900,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen3-Embedding-0.6B' },
    space: 'local:qwen3-embedding-0.6b-int8-qdrant@af95f2c',
  },
  'embeddinggemma-2': {
    id: 'embeddinggemma-2',
    label: 'EmbeddingGemma 2',
    maker: 'Google',
    summary: 'Google’s newer EmbeddingGemma, under the Apache license. Close behind, and slower.',
    repository: 'onnx-community/embeddinggemma-2-ONNX',
    revision: 'daa72c51243991dfcaf9f9137d2c573d8f7790c0',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 495_165, sha256: 'd06edd601f851c633a2519304cbeb8dc6170d7ceb61b436625c17fb9b6e74953' },
      { name: 'model_quantized.onnx_data', path: 'onnx/model_quantized.onnx_data', size: 313_724_928, sha256: '278a7ff1248c3618e4bd11a607fc54f7bdc7778854230f3956d3f86bd9db4f3b' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 32_170_510, sha256: '4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 1_599, sha256: '17bd5d6e9364ca49a534e1502076593317c298d4a663623091ed45388f004874' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 768,
    maxTokens: 2048,
    pooling: 'sentence',
    queryPrefix: 'task: search result | query: ',
    documentPrefix: 'title: none | text: ',
    languages: '100+ languages',
    accuracy: 10,
    speed: 4,
    memory: 1100,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/google/embeddinggemma-2' },
    space: 'local:embeddinggemma-2-q8@daa72c5',
  },
  'granite-english': {
    id: 'granite-english',
    label: 'Granite Embedding English r2',
    maker: 'IBM',
    summary: 'English only. Half the memory of EmbeddingGemma, and nearly as good at finding the right record.',
    repository: 'onnx-community/granite-embedding-english-r2-ONNX',
    revision: '2a49b9c076aa627b14bc528b36b67462808ccc23',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 1_215_232, sha256: '0be6e9b09fb5f56dc4f58120b66d156218a6e26b8c5bc1362ec5676b61d8e5f3' },
      { name: 'model_quantized.onnx_data', path: 'onnx/model_quantized.onnx_data', size: 157_506_560, sha256: '97edcb23cacd7c46a766463c721f761f9360da03206f0676284cff81d7476c7d' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 2_128_614, sha256: 'feeb83348dcb033bc6b9d2e1f7906ca9eb2d122845000c9416d894d7c2927149' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 20_839, sha256: 'ce06781b38bb393db68c9e0709bddd31ef5d88f2c6fbb3fd9f369778fb85e451' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 768,
    // It reads 8,192, but a search would wait behind a record that long. 2,048
    // keeps every wait short, like EmbeddingGemma.
    maxTokens: 2048,
    // Its graph pools by the first token (checked equal to CLS pooling).
    pooling: 'sentence',
    queryPrefix: '',
    documentPrefix: '',
    languages: 'English',
    accuracy: 8,
    speed: 7,
    memory: 750,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/ibm-granite/granite-embedding-english-r2' },
    space: 'local:granite-embedding-english-r2-int8@2a49b9c',
  },  'arctic-l': {
    id: 'arctic-l',
    label: 'Arctic Embed L v2',
    maker: 'Snowflake',
    summary: 'Reads many languages. Needs about 1.8 GB of memory.',
    repository: 'Snowflake/snowflake-arctic-embed-l-v2.0',
    revision: 'ac6544c8a46e00af67e330e85a9028c66b8cfd9a',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 569_721_975, sha256: '4b164a8bd09dd9806e035bdf3c34a2d81848b3db9642ba2e342b8367c00872d8' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 17_083_074, sha256: '39feb9863a378165ab9c5c689047203d789422966c0c58721c5309fd039a8edc' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 1_339, sha256: 'cb058b4c5c0c08738eb028c2ae82ed55cd84ce8999ece76b13472af80f0f77f1' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 1024,
    maxTokens: 2048,
    pooling: 'sentence',
    queryPrefix: 'query: ',
    documentPrefix: '',
    languages: 'Many languages',
    accuracy: 6,
    speed: 7,
    memory: 1800,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/Snowflake/snowflake-arctic-embed-l-v2.0' },
    space: 'local:snowflake-arctic-embed-l-v2.0-int8@ac6544c',
  },
  'arctic-m': {
    id: 'arctic-m',
    label: 'Arctic Embed M v2',
    maker: 'Snowflake',
    summary: 'A smaller Arctic. Reads many languages.',
    repository: 'Snowflake/snowflake-arctic-embed-m-v2.0',
    revision: '95c2741480856aa9666782eb4afe11959938017f',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 310_916_060, sha256: '03d923bb1850ebdccb068e2f3abd8aa43fe81c50d07d037ef103fe3d0fb78e3b' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 17_083_009, sha256: 'f1cc44ad7faaeec47241864835473fd5403f2da94673f3f764a77ebcb0a803ec' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 1_340, sha256: '6f00514620aff01ba8b7291b2394e98daca5be264cb743805232d9ae27494b2a' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 768,
    maxTokens: 2048,
    pooling: 'sentence',
    queryPrefix: 'query: ',
    documentPrefix: '',
    languages: 'Many languages',
    accuracy: 6,
    speed: 5,
    memory: 1300,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v2.0' },
    space: 'local:snowflake-arctic-embed-m-v2.0-int8@95c2741',
  },
  'granite-small-english': {
    id: 'granite-small-english',
    label: 'Granite Embedding Small English r2',
    maker: 'IBM',
    summary: 'English only. Small and quick.',
    repository: 'onnx-community/granite-embedding-small-english-r2-ONNX',
    revision: '1dc7835ba0cb9c76a3618d0bf0c427c97671b3c8',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 598_902, sha256: 'a3fad524afc3f060216a8ddbb1ac89c9b6498fba8995b5718bde879076a2e9ba' },
      { name: 'model_quantized.onnx_data', path: 'onnx/model_quantized.onnx_data', size: 51_885_568, sha256: '1f4cf47e4adec7f7ae09db03d071ba8667e07f9a4203142c7efa8d37fe453597' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 2_128_614, sha256: 'feeb83348dcb033bc6b9d2e1f7906ca9eb2d122845000c9416d894d7c2927149' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 20_839, sha256: 'ce06781b38bb393db68c9e0709bddd31ef5d88f2c6fbb3fd9f369778fb85e451' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 384,
    maxTokens: 2048,
    pooling: 'sentence',
    queryPrefix: '',
    documentPrefix: '',
    languages: 'English',
    accuracy: 4,
    speed: 9,
    memory: 650,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/ibm-granite/granite-embedding-small-english-r2' },
    space: 'local:granite-embedding-small-english-r2-int8@1dc7835',
  },
  'harrier-270m': {
    id: 'harrier-270m',
    label: 'Harrier 270M',
    maker: 'Microsoft',
    summary: 'A smaller Harrier. Reads many languages.',
    repository: 'onnx-community/harrier-oss-v1-270m-ONNX',
    revision: 'd59c919d0159aea2c19ed7d04288fcdd048d0f9c',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 243_493, sha256: '44fe93efec64ac3446703403634fd8410c7dabf3814bf00dc0825f1e2dde75c0' },
      { name: 'model_quantized.onnx_data', path: 'onnx/model_quantized.onnx_data', size: 343_702_016, sha256: 'a81e3db98eaedd77deafe07d7c3c03b254b7e012790a7a1774295aff03d4fbdf' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 20_323_311, sha256: 'ec95be298bea26f90370854faa650744c9fb0a04ca5e5ff95dd3913393ac5e45' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 702, sha256: '135405f3479eaebc473e2e78593f2195c7598948a215ee748758def426b30f59' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 640,
    maxTokens: 2048,
    pooling: 'sentence',
    queryPrefix: 'Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: ',
    documentPrefix: '',
    languages: 'Many languages',
    accuracy: 4,
    speed: 3,
    memory: 740,
    license: { name: 'MIT', url: 'https://huggingface.co/microsoft/harrier-oss-v1-270m' },
    space: 'local:harrier-oss-v1-270m-int8@d59c919',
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
    languages: 'English',
    accuracy: 4,
    speed: 10,
    memory: 280,
    license: { name: 'MIT', url: 'https://huggingface.co/BAAI/bge-small-en-v1.5' },
    space: 'local:bge-small-en-v1.5-int8@ea104da',
  },  'nomic-embed': {
    id: 'nomic-embed',
    label: 'Nomic Embed Text v1.5',
    maker: 'Nomic',
    summary: 'English only. Widely used, and the same model Ollama offers.',
    repository: 'nomic-ai/nomic-embed-text-v1.5',
    revision: 'e9b6763023c676ca8431644204f50c2b100d9aab',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 137_296_292, sha256: 'b4342336debaea79de872370664b0aaeb67dea4605513d00ee236ea871a81f27' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 711_396, sha256: 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 1_191, sha256: 'd7e0000bcc80134debd2222220427e6bf5fa20a669f40a0d0d1409cc18e0a9bc' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 768,
    maxTokens: 2048,
    pooling: 'mean',
    queryPrefix: 'search_query: ',
    documentPrefix: 'search_document: ',
    languages: 'English',
    accuracy: 2,
    speed: 10,
    memory: 740,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/nomic-ai/nomic-embed-text-v1.5' },
    space: 'local:nomic-embed-text-v1.5-int8@e9b6763',
  },
  'gte-modernbert': {
    id: 'gte-modernbert',
    label: 'GTE ModernBERT',
    maker: 'Alibaba',
    summary: 'English only.',
    repository: 'Alibaba-NLP/gte-modernbert-base',
    revision: 'e7f32e3c00f91d699e8c43b53106206bcc72bb22',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 150_218_016, sha256: 'bae96b276d342bf86eeee07c1bdbc0c75bb82bf4033941aab7fabc1e33ee3b44' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 3_583_228, sha256: '6c8aaa9a542084f2457eab775d4eeb51f92a70c0fd9de28d5edb0ddec3c08d30' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 20_867, sha256: '9654072f7c873161814043cf08cb5ed72f71d0b935abcd4e267935cb34352c21' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 768,
    maxTokens: 2048,
    pooling: 'cls',
    queryPrefix: '',
    documentPrefix: '',
    languages: 'English',
    accuracy: 2,
    speed: 6,
    memory: 730,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/Alibaba-NLP/gte-modernbert-base' },
    space: 'local:gte-modernbert-base-int8@e7f32e3',
  },
  'bge-m3': {
    id: 'bge-m3',
    label: 'BGE-M3',
    maker: 'BAAI',
    summary: 'Reads over 100 languages. Needs about 2 GB of memory.',
    repository: 'Xenova/bge-m3',
    revision: '4de13258303883538bd53b696b452bf8099f0858',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 569_694_530, sha256: '0826f8c1ab9edf1801db86c61919d4d108e8bfc0b809ec823ad366882ff0b77d' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 17_082_821, sha256: '6710678b12670bc442b99edc952c4d996ae309a7020c1fa0096dd245c2faf790' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 1_173, sha256: '7e4c1cc848840aeccdd763458c18dd525eb0f795c992e00ebe9c28554e7db2d4' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 1024,
    maxTokens: 2048,
    pooling: 'cls',
    queryPrefix: '',
    documentPrefix: '',
    languages: '100+ languages',
    accuracy: 2,
    speed: 4,
    memory: 1950,
    license: { name: 'MIT', url: 'https://huggingface.co/BAAI/bge-m3' },
    space: 'local:bge-m3-int8@4de1325',
  },
  'granite-97m-multilingual': {
    id: 'granite-97m-multilingual',
    label: 'Granite Embedding 97M Multilingual r2',
    maker: 'IBM',
    summary: 'The smallest that reads many languages, over 200 of them.',
    repository: 'onnx-community/granite-embedding-97m-multilingual-r2-ONNX',
    revision: '536a9f241cb3f02a9c5995a1e708c784bd274859',
    files: [
      { name: 'model_quantized.onnx', path: 'onnx/model_quantized.onnx', size: 97_858_099, sha256: '704c1ebca5fbb7cd83ced41827658ac4c9990c64f7f2874d22b78044e5022e22' },
      { name: 'tokenizer.json', path: 'tokenizer.json', size: 25_301_671, sha256: '51947676cae1f991fa51c6b9a24e14ee5460e5f0b9f692f13bb3159829d1592a' },
      { name: 'tokenizer_config.json', path: 'tokenizer_config.json', size: 12_860, sha256: '6ed69389e30a8ecabfce2f9ebcdf0c908b34056f24d994340f2f216521c057d5' },
    ],
    modelFile: 'model_quantized.onnx',
    dimensions: 384,
    maxTokens: 2048,
    pooling: 'cls',
    queryPrefix: '',
    documentPrefix: '',
    languages: '200+ languages',
    accuracy: 2,
    speed: 8,
    memory: 810,
    license: { name: 'Apache 2.0', url: 'https://huggingface.co/ibm-granite/granite-embedding-97m-multilingual-r2' },
    space: 'local:granite-embedding-97m-multilingual-r2-int8@536a9f2',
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

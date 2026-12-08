# Search by meaning

Ri searches tasks, notes and Stream captures two ways at once: keywords
(SQLite FTS5, BM25) and meaning (vectors in sqlite-vec). This page is how the
meaning half works. People's version: `guide/guides/search.md`.

## Decisions (2026-12-08)

- **A model on the computer, by default, with nothing to set up.** Before
  this, vectors came from OpenAI's `text-embedding-3-small` with an
  `OPENAI_API_KEY`, and without one search quietly became keyword-only. No
  subscription harness offers embeddings, so a key was the only way, and
  almost nobody had one set (the owner's own production Home stopped indexing
  when it moved off the source checkout's `.env.local`). Small open models now
  match that model for this job, so the default is one that runs locally:
  free, private, and working for everyone on first start.
- **EmbeddingGemma 300M, 4-bit ONNX, on onnxruntime-node.** Measured on an
  M-series Mac Mini against 400 of the owner's real tasks: about 100 ms a
  record, 6 to 8 ms a query once loaded, about 1.2 s to load, 600 to 700 MB
  while loaded. The 8-bit build matched full precision more closely (same top
  hit on 40 of 40 queries for both, top-10 overlap 80%) but peaked at 1.85 GB
  on a long record and downloads 110 MB more, so 4-bit it is. Its vectors are
  768 numbers, it reads 2,048 tokens, and it covers 100+ languages.
  Weights: Gemma Terms of Use, downloaded from Hugging Face by each Home, not
  shipped in the release.
- **Native engine, not WebAssembly.** onnxruntime-web runs everywhere, but
  measured four times slower and fails at the model's full length (an integer
  overflow at 2,048 tokens). The native engine has builds for Apple-chip
  Macs, Windows and Linux on x64 and arm64. Intel Macs have none: there,
  search uses keywords unless the person picks another provider, and Settings
  says why (`localEnginePlatform`). Same platform story as local speech.
- **One default and one escape hatch, not a model menu.** Settings, Search
  offers "On this computer" or "Another provider": any OpenAI-compatible
  `/embeddings` endpoint (OpenAI, Ollama, LM Studio, Gemini...). That one path
  covers every hosted and self-hosted model without Ri knowing each.
- **Merged by rank.** Hybrid search fuses the two ranked lists with
  reciprocal-rank fusion (k = 60), not the old 70/30 blend of raw scores:
  cosine similarity and BM25 aren't on one scale, so no fixed weight holds.
  A record both lists find ranks first. Scores are scaled to 0..1.
- **Chats aren't embedded yet.** Keyword search over every message already
  exists (`chat_events_fts`). If meaning search over chats comes, the unit is
  one short card per chat (title, first message, status line, handoff), not
  every event: 119k messages and 79M characters on the owner's Home, mostly
  agent output.

## Pieces

| Piece | File | Does |
| --- | --- | --- |
| Model pin | `src/lib/embeddings/local/model.ts` | Revision, files, sizes, SHA-256, prompts, platform support |
| Installer | `src/lib/embeddings/local/install.ts` | Resumable, checked download into `<work dir>/search-model/<revision>` |
| Engine | `src/lib/embeddings/local/engine.ts` | The model in a child Node process over IPC |
| Provider | `src/lib/embeddings/provider.ts` | Local or custom, behind one `embed(texts, kind)` |
| Custom | `src/lib/embeddings/custom.ts` | OpenAI-compatible client |
| Settings | `src/lib/embeddings/settings.ts` | `<config>/search.json`, the key sealed with the integration key |
| Space | `src/lib/embeddings/space.ts` | Which model made the stored vectors |
| Index | `src/lib/embeddings/indexer.ts` | Keeps vectors current in the background |
| Search | `src/lib/embeddings/search.ts` | Vector, keyword and fused search |
| Settings UI | `src/components/settings/sections/search-section.tsx`, `src/lib/embeddings/router.ts` | Status and provider choice |

## The engine

The model runs in a child process spawned with `node -e <source>` (the
source is a string in `engine.ts`, so nothing extra ships or is located at
runtime). The child loads `onnxruntime-node` and `@huggingface/tokenizers`
from the installation by absolute path (`runtimeRequire`), tokenizes, keeps
the first 2,047 tokens and the end marker, and returns the model's
`sentence_embedding` (pooled, projected, normalized in the graph).

Why a child: native code can crash, the model holds hundreds of MB, and the
server's single thread (better-sqlite3) must never wait on it. A crash fails
the record in progress and the next request starts a new child. Three crashes
in a minute pause it for a minute. It exits after five idle minutes. It gets
only PATH, HOME, temp folders and locale from the environment, never keys or
Home paths. Records go one at a time, and a query goes ahead of records
waiting, so a search waits for at most one record. In the CLI the child is
unreferenced when idle, so `ri agent search` exits as soon as it answers.

Queries and documents get the prompts EmbeddingGemma was trained with
(`task: search result | query: ` and `title: none | text: `).

## The space

`embeddings_space` (one row) names the model and vector size the stored
vectors came from. `embeddings_vec` holds one size, so a different model
means a new space: `resetSpace` drops and remakes the table at the new size
and deletes every `embeddings` row, in one transaction. Search compares a
query's vector only when the active provider's model is the space's
(`spaceMatches`), otherwise it throws `SearchByMeaningUnavailable` and hybrid
search answers with keywords. A Home from before this change has no space row
and its OpenAI vectors (1,536 numbers) are dropped on the first start, since
no key exists to query them.

`scripts/db-rebuild.ts` remakes the new file's vector table at the old file's
size before copying vectors.

## The index

Started by `instrumentation.ts` in a personal Home's server only (a team runs
no AI). It runs 10 s after start, every 10 minutes, and 1.5 s after a save in
this process (`scheduleEmbedding`, called by the query layer). Each run:

1. If the provider isn't ready, starts the local download (retrying after 5
   minutes, 30 minutes, then every 2 hours) and stops there.
2. `resetSpace` for the active provider (a no-op when it matches).
3. Removes vectors whose record is gone.
4. Collects records with no vector or saved since their vector
   (`julianday(updated_at) >= julianday(embeddings.created_at)`), what this
   process saved first, then newest first. A save from the CLI, which runs no
   index, is found this way.
5. For each: no text, delete the vector. Same text hash, confirm it (bump
   `embeddings.created_at`). Otherwise embed and `persistEmbeddingIfCurrent`,
   which writes only if the record's text is still what was embedded.

A local-model failure on one record skips that record until its text changes.
A custom provider failure stops the run and is shown in Settings, and the
next run tries again.

Saves never call a model, so a save can never fail or wait on one.

## Releases and CI

`onnxruntime-node` ships every platform's build (about 290 MB).
`pruneForeignSearchEngines` (`desktop/package-files.mjs`) keeps only the
release's own, and on Macs drops the duplicate versioned dylib (the binding
loads `libonnxruntime.1.dylib`), so a Mac release grows by about 46 MB. Its
install script only downloads GPU builds, so it's off in `allowBuilds`.
`desktop/native-probe.mjs` loads the kept build at packaging time, and
`desktop/search-smoke.ts` runs the real model through each package's own Node
in `desktop.yml`, with the model cached per revision. Smokes set
`RI_SEARCH_MODEL_DOWNLOAD=off` so each fixture Home doesn't download 210 MB.
`pnpm dev:reseed` keeps the downloaded model across reseeds.

## Changing the model

Change `model.ts` (revision, files, prefixes, dimensions) and give it a new
`LOCAL_MODEL_ID`. Every Home starts a new space and re-indexes on its next
start: about 100 ms a record on an Apple-chip Mac.

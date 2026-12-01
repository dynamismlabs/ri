import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as q from '@/lib/db/queries';

vi.setConfig({ testTimeout: 60_000 });

// The kit's switch is the builder's (and the kit's) to test. Here it only records what it was asked.
const applied: string[] = [];
vi.mock('./builder', async (original) => {
  const actual = await original<typeof import('./builder')>();
  return {
    ...actual,
    applyChange: vi.fn(async (sourceId: string) => { applied.push(sourceId); return { id: 'job', sourceId, kind: 'change', state: 'running', steps: [], startedAt: '' }; }),
  };
});

// Which app each builder chat works on.
const chats = new Map<string, { surfaceKind: string; surfaceRef: string }>();
vi.mock('@/lib/db/queries', async (original) => {
  const actual = await original<typeof import('@/lib/db/queries')>();
  return { ...actual, getChatSession: vi.fn((id: string) => chats.get(id)) };
});

const { applyMergedUpdate } = await import('./update-apply');
const { startChange } = await import('./builder');
const { turnFinished } = await import('@/lib/sessions/turn-finished');

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Kit', '-c', 'user.email=kit@x', ...args], { cwd, encoding: 'utf8' }).trim();
function commit(folder: string, file: string, text: string, message = `Write ${file}`) {
  fs.writeFileSync(path.join(folder, file), text);
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', message);
  return git(folder, 'rev-parse', 'HEAD');
}

let root: string;
let folder: string;
let update: string;

/** An app the person changed, with Update's change open and the catalog's update fetched but not merged. */
async function updateWaitingOnTheBuilder() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-update-apply-'));
  folder = path.join(root, 'tide-log');
  fs.mkdirSync(folder);
  git(folder, 'init', '-q', '-b', 'main');
  const v1 = commit(folder, 'README.md', 'Tide Log\n');
  git(folder, 'checkout', '-q', '-b', 'upstream');
  update = commit(folder, 'README.md', 'Tide Log, with heights\n', 'v1.1.0');
  git(folder, 'checkout', '-q', 'main');
  commit(folder, 'README.md', 'My Tide Log\n', 'My change');
  const source = q.createAppSource({ name: 'Tide Log', createdByRi: true, folder, catalogId: 'tide-log', catalogVersion: 'v1.0.0', catalogCommit: v1 });
  const change = await startChange(source.id);
  q.updateAppSource(source.id, { changeUpdateCommit: update });
  return { source, work: change.changeFolder! };
}

/** What the builder does: merge, keep what the person meant, commit. */
function builderMerges(work: string) {
  try { git(work, 'merge', '-q', '--no-edit', update); } catch { /* It conflicts. */ }
  fs.writeFileSync(path.join(work, 'README.md'), 'My Tide Log, with heights\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '--no-edit');
}

beforeEach(() => { applied.length = 0; chats.clear(); });
afterEach(() => {
  for (const source of q.listAppSources()) q.deleteAppSource(source.id);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

describe('an update the builder merges', () => {
  it('applies once the merge is committed, and not before', async () => {
    const { source, work } = await updateWaitingOnTheBuilder();
    // Not merged yet.
    expect(await applyMergedUpdate(source.id)).toBeNull();
    // Merging, with the conflict not yet resolved.
    expect(() => git(work, 'merge', '-q', '--no-edit', update)).toThrow();
    expect(await applyMergedUpdate(source.id)).toBeNull();
    // Resolved but not committed.
    fs.writeFileSync(path.join(work, 'README.md'), 'My Tide Log, with heights\n');
    git(work, 'add', '-A');
    expect(await applyMergedUpdate(source.id)).toBeNull();
    expect(applied).toEqual([]);
    // Committed, with more edits not committed yet.
    git(work, 'commit', '-q', '--no-edit');
    fs.writeFileSync(path.join(work, 'notes.md'), 'Still writing\n');
    expect(await applyMergedUpdate(source.id)).toBeNull();
    fs.rmSync(path.join(work, 'notes.md'));
    // Committed and clean: Ri applies it, once per commit.
    expect(await applyMergedUpdate(source.id)).not.toBeNull();
    expect(applied).toEqual([source.id]);
    expect(await applyMergedUpdate(source.id)).toBeNull();
    // A fix the builder commits after failed checks is applied the same way.
    commit(work, 'fix.md', 'Fixed\n');
    expect(await applyMergedUpdate(source.id)).not.toBeNull();
    expect(applied).toEqual([source.id, source.id]);
  });

  it('applies when a turn of the app\'s builder chat finishes, and only that chat\'s', async () => {
    const { source, work } = await updateWaitingOnTheBuilder();
    chats.set('builder', { surfaceKind: 'app-builder', surfaceRef: source.id });
    chats.set('other', { surfaceKind: 'note', surfaceRef: source.id });
    builderMerges(work);
    turnFinished('other');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(applied).toEqual([]);
    turnFinished('builder');
    await vi.waitFor(() => expect(applied).toEqual([source.id]));
  });

  it('leaves a change that isn\'t an update to the person', async () => {
    const { source, work } = await updateWaitingOnTheBuilder();
    q.updateAppSource(source.id, { changeUpdateCommit: null });
    builderMerges(work);
    expect(await applyMergedUpdate(source.id)).toBeNull();
    expect(applied).toEqual([]);
  });
});

describe('opening changes', () => {
  it('opens a second change in the same second under the next free name', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    const { source, work } = await updateWaitingOnTheBuilder();
    const { discardChange } = await import('./builder');
    // The first change's folder stays on disk (a discard that couldn't remove it, or a test's leftovers).
    await discardChange(source.id);
    fs.mkdirSync(work, { recursive: true });
    const again = await startChange(source.id);
    expect(again.changeFolder).toBe(`${work}-2`);
    expect(fs.existsSync(again.changeFolder!)).toBe(true);
    vi.useRealTimers();
  });
});

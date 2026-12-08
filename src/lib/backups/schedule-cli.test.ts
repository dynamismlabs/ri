import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BackupCliError, askBackupCli } from './schedule';

const FAKE = { file: process.execPath, args: [path.join(__dirname, 'test', 'fake-cli.mjs')], env: { RI_ROOT: '/pinned/home' } };
let work: string;
let saved: string | undefined;
beforeEach(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-backup-cli-'));
  saved = process.env.RI_WORK_DIR;
  process.env.RI_WORK_DIR = work;
});
afterEach(() => {
  if (saved === undefined) delete process.env.RI_WORK_DIR;
  else process.env.RI_WORK_DIR = saved;
  fs.rmSync(work, { recursive: true, force: true });
});

it("reads the answer of `ri backup <args> --json`, run in the Home's work folder for the pinned Home", async () => {
  const answer = await askBackupCli<{ ok: boolean; args: string[]; cwd: string; home: string }>(['add', '/Volumes/Backup Drive/Ri Backups'], 10_000, FAKE);
  expect(answer).toMatchObject({ ok: true, args: ['backup', 'add', '/Volumes/Backup Drive/Ri Backups', '--json'], home: '/pinned/home' });
  expect(fs.realpathSync(answer.cwd)).toBe(fs.realpathSync(work));
});

it("gives up on a process that doesn't answer, instead of waiting on a drive forever", async () => {
  const started = Date.now();
  const error = await askBackupCli(['hang'], 500, FAKE).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BackupCliError);
  expect(error).toMatchObject({ timedOut: true, message: expect.stringMatching(/didn't answer within/) });
  expect(Date.now() - started).toBeLessThan(5000);
});

it('says what went wrong when the process fails without an answer', async () => {
  await expect(askBackupCli(['fail'], 10_000, FAKE)).rejects.toMatchObject({ timedOut: false, message: 'Error: something broke' });
  await expect(askBackupCli(['add'], 10_000, null)).rejects.toThrow(/can't run its backup command here/);
});

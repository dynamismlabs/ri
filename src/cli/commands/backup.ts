/**
 * `<app> backup`: this Home's nightly backups (docs/backups.md).
 *
 *   ri backup                     back up now, and wait for it
 *   ri backup status              where they go, how the last went, the backups there
 *   ri backup place <folder>      send them to a folder: a cloud drive, a drive, a share
 *   ri backup place --this-computer   the folder beside the Home (the default)
 *   ri backup keep <n>            how many to keep
 *   ri backup after "<command>"   run a command after each backup, to send it on
 *   ri backup after --clear
 *   ri backup check [name]        read a backup back and prove it would restore
 *   ri backup recovery-key        the key that opens a backup's secrets
 *   ri backup run --scheduled     what the Home's nightly timer starts
 *
 * Restoring is `ri home import <backup> --recovery-key <key>` in an empty
 * folder, then `ri home claim` and `ri start`.
 */

import pc from 'picocolors';
import { Command } from 'commander';

function bytes(n: number | undefined): string {
  if (!n) return '0 MB';
  return n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`;
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

async function backUpNow(scheduled: boolean): Promise<void> {
  const { runBackup } = await import('@/lib/backups/run');
  const record = await runBackup({
    by: scheduled ? 'schedule' : 'person',
    log: (line) => console.log(scheduled ? `${new Date().toISOString()} ${line}` : pc.dim(line)),
  });
  if (!record) {
    console.log(scheduled ? `${new Date().toISOString()} A backup or check is already running.` : 'A backup or check is already running. `ri backup status` shows it.');
    return;
  }
  if (!record.ok) {
    console.error(scheduled ? `${record.finishedAt} failed: ${record.error}` : pc.red(record.error ?? 'The backup failed.'));
    process.exitCode = 1;
    return;
  }
  const line = `Backed up in ${record.seconds}s, ${bytes(record.bytes)}: ${record.dir}`;
  console.log(scheduled ? `${record.finishedAt} ${line}` : pc.green(line));
}

export function registerBackupCommand(program: Command) {
  const backup = program
    .command('backup')
    .description("Back up this Home now, or see and change where its nightly backups go")
    .action(() => backUpNow(false));

  backup
    .command('run')
    .description('Back up now (what the nightly timer runs)')
    .option('--scheduled', 'log for the backup log instead of a person')
    .action((opts: { scheduled?: boolean }) => backUpNow(!!opts.scheduled));

  backup
    .command('status')
    .description('Where backups go, how the last one went, and the backups there')
    .option('--json', 'print it as JSON')
    .action(async (opts: { json?: boolean }) => {
      const { backupOverview } = await import('@/lib/backups/schedule');
      const o = backupOverview({ live: true });
      if (opts.json) {
        console.log(JSON.stringify(o, null, 2));
        return;
      }
      console.log(`Backups go to ${o.place}${o.isDefaultPlace ? pc.yellow(' (this computer only)') : ''}, keeping ${o.keep}.`);
      if (o.after) console.log(`After each one: ${o.after}`);
      if (!o.enabled) console.log(pc.yellow('Nightly backups are off for this Home.'));
      if (o.running) console.log(pc.cyan(`${o.running.kind === 'check' ? `Checking ${o.running.target}` : 'Backing up'} since ${when(o.running.startedAt)}.`));
      if (o.lastAttempt && !o.lastAttempt.ok) console.log(pc.red(`Last backup failed ${when(o.lastAttempt.finishedAt)}: ${o.lastAttempt.error}`));
      console.log(o.lastSuccess ? `Last backup: ${when(o.lastSuccess.finishedAt)}.` : 'No backups yet.');
      console.log(pc.dim(`Next: ${when(o.nextAt)}.`));
      for (const b of o.backups) {
        const check = b.check ? (b.check.ok ? pc.green(' checked') : pc.red(` check failed: ${b.check.problems[0]}`)) : '';
        console.log(`  ${b.name}  ${bytes(b.totalBytes)}${check}`);
      }
    });

  backup
    .command('place [folder]')
    .description('Choose the folder backups go into')
    .option('--this-computer', 'the folder beside the Home, on this computer (the default)')
    .action(async (folder: string | undefined, opts: { thisComputer?: boolean }) => {
      const { updateBackupSettings, defaultPlace } = await import('@/lib/backups/state');
      const { suggestPlaces, validatePlace } = await import('@/lib/backups/places');
      if (opts.thisComputer) {
        updateBackupSettings({ place: null, placeChosen: true });
        console.log(`Backups go to ${defaultPlace()}, on this computer. They won't survive this computer dying.`);
        return;
      }
      if (!folder) {
        console.log('Places Ri can see here:');
        for (const s of suggestPlaces()) console.log(`  ${s.label.padEnd(16)} ${s.path}${s.offComputer ? '' : pc.dim('  (this computer only)')}`);
        console.log(pc.dim('Choose one with `ri backup place <folder>`.'));
        return;
      }
      const checked = validatePlace(folder);
      if (!checked.ok) {
        console.error(checked.reason);
        process.exitCode = 1;
        return;
      }
      updateBackupSettings({ place: checked.path, placeChosen: true });
      console.log(pc.green(`Backups go to ${checked.path}.`), pc.dim('Run `ri backup` to make one now.'));
    });

  backup
    .command('keep <count>')
    .description('How many backups to keep (the oldest are removed)')
    .action(async (count: string) => {
      const { updateBackupSettings, MAX_KEEP } = await import('@/lib/backups/state');
      const n = Number(count);
      if (!Number.isInteger(n) || n < 1 || n > MAX_KEEP) {
        console.error(`Give a whole number from 1 to ${MAX_KEEP}.`);
        process.exitCode = 1;
        return;
      }
      updateBackupSettings({ keep: n });
      console.log(`Keeping the newest ${n}.`);
    });

  backup
    .command('after [command]')
    .description('Run a command after each backup, to send it to cloud storage')
    .option('--clear', 'stop running one')
    .action(async (command: string | undefined, opts: { clear?: boolean }) => {
      const { readBackupSettings, updateBackupSettings } = await import('@/lib/backups/state');
      if (opts.clear) {
        updateBackupSettings({ after: null });
        console.log('Nothing runs after a backup now.');
        return;
      }
      if (!command) {
        const current = readBackupSettings().after;
        console.log(current ? `After each backup: ${current}` : 'Nothing runs after a backup.');
        console.log(pc.dim('It runs with RI_BACKUP_DIR (the new backup), RI_BACKUP_PLACE (the folder they go to) and RI_BACKUP_NAME set.'));
        return;
      }
      updateBackupSettings({ after: command });
      console.log(`After each backup: ${command}`);
      console.log(pc.dim('If it fails, the backup counts as failed and Ri tells you. Run `ri backup` to try it now.'));
    });

  backup
    .command('check [name]')
    .description('Read a backup back and prove it would restore (the newest when no name is given)')
    .action(async (name: string | undefined) => {
      const { backupOverview } = await import('@/lib/backups/schedule');
      const { runCheck } = await import('@/lib/backups/run');
      const target = name ?? backupOverview({ live: true }).backups[0]?.name;
      if (!target) {
        console.error('There are no backups to check yet. Run `ri backup` first.');
        process.exitCode = 1;
        return;
      }
      console.log(pc.dim(`Checking ${target}...`));
      const { BackupError } = await import('@/lib/backups/run');
      let result: Awaited<ReturnType<typeof runCheck>>;
      try {
        result = await runCheck(target, { by: 'person' });
      } catch (err) {
        if (!(err instanceof BackupError)) throw err;
        console.error(err.message);
        process.exitCode = 1;
        return;
      }
      if (!result) {
        console.log('A backup or check is already running. `ri backup status` shows it.');
        return;
      }
      for (const note of result.notes) console.log(pc.dim(note));
      if (!result.ok) {
        console.error(pc.red(`${target} has problems:`));
        for (const p of result.problems) console.error(`  ${p}`);
        process.exitCode = 1;
        return;
      }
      console.log(pc.green(`${target} is good: every file matches, and the database inside is the one that was backed up.`));
    });

  backup
    .command('recovery-key')
    .description("Show the key that opens your backups' Connectors and sign-ins when you restore")
    .action(async () => {
      const { readBackupSettings } = await import('@/lib/backups/state');
      console.log(readBackupSettings().recoveryKey);
      console.log(pc.dim('Keep it somewhere other than this computer, like a password manager.'));
    });
}

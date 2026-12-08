# Backups that leave the computer

A Home lives on one computer. `ri commit` and `ri snapshot` keep history on that same disk, so if
the computer dies, is lost or stolen, the Home goes with it. Every Home now backs itself up each
night, to every place the person chose: folders on this computer, other drives, cloud drives'
folders, and cloud storage, as many of each as they like (Trey, 2026-12-07: "local, multiple local,
cloud, multiple cloud"). Guide pages: `guide/guides/backups.md` and `guide/guides/cloud-backups.md`.

## The split: what Ri owns, what agents do

Decided with Trey on 2026-12-07.

Ri owns the parts that have to be right every time and can never fail quietly:

- **A consistent copy.** A plain `cp data.db` while Ri writes gives a torn copy that looks fine.
  `createHomeBackup` (`src/lib/home/backup.ts`) copies through SQLite's online backup API, checks
  it, and checksums every file.
- **The schedule.** Every Home, on every platform, with nothing to install.
- **Knowing when it stopped working.** A failure notification and a status in Settings.
- **Restore.** `ri home import <backup> --recovery-key <key>`, then `ri home claim`.

Where backups end up varies with each person's setup, so a place is one of two kinds, and there can be
any number of each:

- **A folder.** iCloud Drive, Dropbox, Google Drive, OneDrive, Box, external drives and network
  shares are all folders, so Ri offers the ones it finds by name (`places.ts`) and needs no
  provider code.
- **Cloud storage**, an rclone remote and path (`b2:my-ri-backups`), for buckets and servers with
  no folder here. rclone reaches B2, R2, S3, GCS, SFTP and dozens more with one set of commands,
  and its remotes are set up once with `rclone config`. The guide walks through it, and a person's
  agent can follow that page. Ri uploads, lists and prunes there itself (`cloud.ts`). This replaced
  an earlier after-backup shell command, which left Ri unable to list, prune or report on the copy.

## Files

`src/lib/backups/`:

| File | What it does |
| --- | --- |
| `state.ts` | `.config/backups/`: `settings.json` (places, keep, recovery key), `status.json` (last run, each place's last result and listing, failing streak, checks), `running.json` (the backup or check running now, by pid). Machine-local: `CONFIG_MACHINE_LOCAL` keeps the folder out of every backup and every move. |
| `pack.ts` | zstd (built into Node, gzip on an older Node), the recovery key, and locking secrets. |
| `run.ts` | One backup, start to finish, to every place. Pruning. Checking a backup. |
| `cloud.ts` | rclone: find it, list its remotes, upload, list this Home's backups, remove. |
| `manage.ts` | Adding and removing places and setting a place's own keep, for Settings and the CLI. |
| `list.ts` | This Home's backups in a folder, from small files only. |
| `schedule.ts` | When backups are due, the server's timer, the failure notification, and the overview Settings shows. |
| `places.ts` | Places Ri can see on this computer, and checking a folder a person typed. |
| `router.ts` | tRPC `backups.*`, `homeOwnerProcedure` only. |

Also: `src/cli/commands/backup.ts` (`ri backup`), `src/lib/actions/backup-actions.ts`
(`backup_status`, `backup_now`), and the Backups section and Get started item in Settings.

## A backup

1. `createHomeBackup` into `<work dir>/backup-staging/ri-<stamp>`. The work folder is never
   backed up, so staging there is allowed. The raw database copy needs the space, so there's a
   free-space check first, for staging and for the place.
2. Packed once into `<work dir>/backup-staging/ri-<stamp>.packed`:
   - `data.db.zst`, compressed as it streams.
   - `secrets.enc`: every file under `.config/` that the backup carries (Connector tokens, the
     host token, VAPID keys, team keys), locked with AES-256-GCM. A per-file key comes from the
     recovery key with HKDF and a fresh salt. The header is authenticated data.
   - Everything else as it was.
   - `manifest.json`, format 2. `files` lists every file as it was in the Home, with checksums.
     `packed` says where the database and the secrets went, with the packed files' checksums and
     the key's id.
   - `ri-backup.json`, a small summary (home id, root, size, key id), written first so a partial
     run is known as this Home's.
3. Sent to each place in turn. A folder gets a copy (cloned file by file where the disk allows)
   as `ri-<stamp>.partial`, renamed to `ri-<stamp>` when complete. Cloud storage gets it through
   `rclone copy`, the summary last, so a backup without one was cut short (and is removed after a
   day). Then that place's backups past its keep are removed: its own number when it has one
   (a small iCloud plan, a big drive), otherwise the settings' `keep`. Only backups whose summary names this
   Home are ever removed, because a place can be shared between Homes or with the person's files.
4. A place that fails doesn't stop the others. The run is `ok` only when every place got it, and
   its error names each place that didn't and why ("Saved to iCloud Drive, but not to Seagate
   (Can't reach ...)"). Each place's last result and listing go into the status for Settings.

A place whose parent is missing (an unplugged drive, a removed cloud app) is never created.
Otherwise the backup would land on the computer's own disk under a path that looks like the drive.
The default place, `<home>-backups` beside the Home, is the one exception.

## The recovery key

32 random bytes, shown as 13 groups of 4 base32 characters. It is not a password (nobody types it
from memory), so it needs no stretching. It is made the first time anything reads the settings,
never changes (backups already locked with it would stop opening), and never travels in a backup.

Losing it costs reconnecting Connectors, pairing devices and rejoining teams. It never costs data:
`restoreHomeBackup` restores everything else and reports `secretsLeftOut`. A wrong key is refused by
its id before anything is written.

The recovery key is optional, and costs nothing until a restore. That's why it was chosen over
leaving secrets out (which makes every restore a reconnect) and over encrypting the whole backup
with a passphrase (where losing the passphrase loses the backup).

## When backups run

The first 03:30, local time, after the last attempt (or after Ri first looked, for a new Home).
A computer asleep at 03:30 backs up when it's next running. After a failure, Ri tries again six
hours later, or at 03:30 if that comes first.

The server never runs a backup itself: copying and hashing many gigabytes would stall its one
thread. `startBackupTimer` looks every ten minutes and starts `ri backup run --scheduled` as a
detached process through the session CLI launcher (`ensureSessionCli`), which pins this Home. The
run outlives a server restart. `running.json` keeps two runs from overlapping, whoever starts
them. Output goes to `<work dir>/backup.log`.

Off for the test home and with `RI_BACKUPS=off`.

## Telling the person

- **Settings, Backups**: the last run, any error in plain words, a warning while every place is
  on this computer, Back up now, the places with each one's last result and backups (Check and
  Reveal on folders), Add a place (suggestions, another folder, cloud storage), Remove, how many
  each place keeps, and the recovery key.
- **Get started**: "Choose where backups go", done once a place is chosen, the default included.
- **A notification**, `system.backup_failed`, on the first failure of a streak. The streak's
  start is kept in the status file, so it holds across restarts and never repeats. A success ends
  the streak.
- **Chats**: `backup_status` answers "are my backups working?". Where backups go stays the
  person's choice in Settings, so no action changes it, and no action shows the key.

## Checking a backup

Checking works on folder places: downloading a whole backup from cloud storage to check it isn't
worth the time and the bill. `checkBackup` re-reads every file against its checksum, decompresses the database while hashing
it (nothing written) and compares that with the checksum taken before it was packed, and unlocks
the secrets with this Home's key and compares each file. It runs as `ri backup check` in its own
process, like a backup.

## Ideas, not built

- **The main chat asks, about a week in.** One card ("Your backups stay on this computer. If it
  dies, they go with it", with Choose a place and Not now), posted by Ri on a fixed rule once the
  Home has something worth losing. Proposed 2026-12-07. Trey: overengineered for now, since Ri
  doesn't do that kind of thing yet. Get started carries the ask instead.
- **Shipping rclone with Ri.** Cloud storage needs rclone installed. Packaging it for four
  platforms waits until installing it is what people struggle with.
- **Incremental backups.** Each backup is a full copy, which a cloud folder re-uploads nightly.
  zstd output doesn't dedupe, so this would need a chunked store like restic over the raw database.
- **Encrypting the whole backup.** The guide shows rclone's crypt remote for people who want it.

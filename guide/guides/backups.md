---
title: Back up your Ri
description: Ri saves a copy of your Home every night, and you choose where it goes so a dead computer doesn't take your data with it.
---

Everything in your Ri lives in your Home, on one computer. If that computer's disk dies, or it's lost or stolen, your Home goes with it. Backups are how you get it back.

Ri backs up your Home every night at 3:30 in the morning. If the computer is asleep or off then, it backs up as soon as it's running again. Each backup is a full copy: your tasks, notes, chats, files, skills and settings.

## Choose where backups go

At first, backups go to a folder next to your Home, on the same computer. That covers mistakes, like something deleted by accident, but not losing the computer. So pick a place that isn't this computer's own disk.

Open **Settings**, then **Backups**, and choose a place under **Where backups go**. Ri lists the places it finds on this computer:

| Place | What to know |
| --- | --- |
| iCloud Drive | Backups sync to iCloud. Your iCloud plan needs room for them. See how much below. |
| Dropbox, Google Drive, OneDrive or Box | Each one shows up when its app is installed and signed in on this computer. |
| An external drive | Keep it plugged in. If it's unplugged when a backup runs, the backup fails and Ri tells you. |
| A network drive | A NAS or a shared folder on another computer. It has to be connected when backups run. |
| Another folder | Type the full path to any folder. |

Ri puts the backups in a folder named Ri Backups in the place you choose. Then click **Back up now** to make the first one there.

In a terminal, `ri backup place` lists the same places, and `ri backup place` followed by a folder chooses one.

On a server with no iCloud or Dropbox, send backups to cloud storage instead. See [Send backups to cloud storage](/docs/guides/cloud-backups).

## Save your recovery key

A backup includes what connects your Ri to the rest of your life: your Connectors, your paired devices and your teams. Ri locks those with a recovery key, so they stay safe even in a cloud folder. Everything else in a backup opens without the key.

Copy the key from **Settings**, under **Backups**, or run `ri backup recovery-key`. Keep it somewhere other than this computer, like a password manager. Without it, a restore still brings back all your data, and you reconnect your Connectors and pair your devices again.

## See that backups work

**Settings**, under **Backups**, shows when the last backup finished, how big it was and where it went, with the recent backups below.

If a backup fails, Ri says why there and sends you a notification. You hear about it once, until backups work again. Ri tries again a few hours later by itself, so a drive you plug back in the morning is backed up the same day.

To be sure a backup would restore, click **Check** next to it. Ri reads the whole backup back and confirms every file matches, without changing anything. In a terminal, `ri backup check` checks the newest one.

You can also ask your main chat whether your backups are working. It can see the same status.

## How much space backups take

Ri keeps the newest 7 backups and removes older ones. Change how many under **Keep**, or with `ri backup keep` and a number.

A backup is smaller than your Home, because Ri compresses the database. Files you attached are copied as they are. **Settings** shows the size of each backup, so multiply that by how many you keep to see how much room the place needs.

Every backup is a full copy. A cloud folder uploads the whole thing each night, so a slow connection may still be uploading in the morning. That's fine, as long as it finishes before the next one.

## Restore from a backup

A restore puts a backup into an empty Home folder, checking every file as it goes. It never writes over a Home that's there.

1. On the computer you're restoring to, install Ri if it isn't there yet. See [Install Ri](/docs/getting-started/install). With the desktop app, turn on **Add `ri` to Terminal** in **Settings**, under **This computer**.
2. If Ri is running there, stop it with `ri stop`. If an old Home is in the way, rename its folder to set it aside. [Your Home](/docs/concepts/home) says where the folder is.
3. Get the backup onto this computer. It's a folder named for its date, like ri-20261208-033004, in the place your backups went.
4. Restore it with your recovery key: `ri home import ~/Downloads/ri-20261208-033004 --recovery-key` followed by your key.
5. Run `ri home claim`, then `ri start`.

If you restored onto a new computer, your phone and other devices need its address. Pair them again, or run `ri connect --address` with the new address on each one.

## Other ways to keep a copy

Backups are the way to survive losing the computer. Ri has two more tools for history on the same computer. See [Your data and backups](/docs/guides/data-and-backups).

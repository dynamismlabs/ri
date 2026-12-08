---
title: Send backups to cloud storage
description: On a server, or any computer without a cloud drive app, have Ri send each backup to Backblaze, Cloudflare R2, Amazon S3 or another computer.
---

A cloud drive app like iCloud or Dropbox is the easiest way to get backups off your computer. See [Back up your Ri](/docs/guides/backups). A server usually has no such app. There, Ri can run a command after each backup to send it on.

This page sets that up with rclone, a free tool that copies files to almost any storage service. It takes about fifteen minutes.

You can also ask your agent: "Set up my Ri backups to go to Backblaze." It can follow this page with you. You still create the storage account and its keys yourself.

## How it works

Each night Ri saves a backup to its folder on this computer, then runs your command. The command makes your storage match that folder: new backups go up, and the ones Ri removed come off. If the command fails, the backup counts as failed and Ri tells you, so an upload that stopped working doesn't go unnoticed.

Your recovery key keeps your Connectors and devices locked inside every backup, so the storage service never sees them. To encrypt the rest too, see the last section.

## 1. Install rclone

| Computer | Command |
| --- | --- |
| Mac | `brew install rclone` |
| Linux | `sudo apt install rclone`, or your system's package manager |
| Windows | `winget install Rclone.Rclone` |

## 2. Make storage for the backups

Pick one. Each needs an account with the service and a key that only reaches the backups.

**Backblaze B2**

1. Make a Backblaze account and open B2 Cloud Storage.
2. Create a private bucket, with a name like my-ri-backups.
3. Under Application Keys, add a key that can reach that bucket only. Copy its keyID and applicationKey. Backblaze shows the second one only once.

**Cloudflare R2**

1. In your Cloudflare dashboard, open R2 and create a bucket.
2. Under Manage R2 API Tokens, create a token with Object Read and Write on that bucket. Copy its Access Key ID, its Secret Access Key, and your account's S3 endpoint.

**Amazon S3**

1. Create a bucket in the S3 console, and leave Block all public access on.
2. In IAM, create a user that can reach that bucket only, and create an access key for it. Copy the access key ID and the secret.

**Another computer over SSH**

The other computer needs SSH turned on and room for the backups. Check you can sign in from this computer without a password: `ssh you@other-computer`.

## 3. Connect rclone to it

Run `rclone config`. Choose `n` for a new remote, name it `backups`, and pick your storage from the list:

| Storage | Choose |
| --- | --- |
| Backblaze B2 | Backblaze B2 |
| Cloudflare R2 | Amazon S3 Compliant Storage Providers, then Cloudflare R2 |
| Amazon S3 | Amazon S3 Compliant Storage Providers, then Amazon Web Services |
| Another computer | SSH/SFTP |

Paste the keys when it asks, and keep the suggested answers for everything else. Then check it works. `rclone lsd backups:` lists your buckets, or the folders on the other computer.

Keep the keys with your recovery key. To restore on a new computer, you set up rclone there the same way.

## 4. Have Ri run it after each backup

Open **Settings**, then **Backups**, then **Cloud storage**. In **Run a command after each backup**, put this, with your bucket's name at the end:

```sh
rclone sync "$RI_BACKUP_PLACE" backups:my-ri-backups
```

For another computer, put a folder there after the colon, like `backups:ri-backups`. On Windows, write `"%RI_BACKUP_PLACE%"` in place of `"$RI_BACKUP_PLACE"`.

Use a bucket or folder that holds only your backups. The command removes anything there that isn't in your backups folder.

In a terminal, `ri backup after` followed by the command in single quotes does the same.

Now click **Back up now**. When it's done, Settings says the backup worked, or shows what the command printed when it failed. If it says rclone wasn't found, give its full path, which `which rclone` prints, in place of `rclone`.

## Restore from cloud storage

Copy a backup down, then restore it as usual. On a new computer, set up rclone with step 3 first.

```sh
rclone copy backups:my-ri-backups/ri-20261208-033004 ~/ri-20261208-033004
```

Then follow the steps under Restore from a backup in [Back up your Ri](/docs/guides/backups).

## Encrypt everything before it leaves

Your Connectors and devices are always locked. To encrypt your tasks, notes and files too, put an rclone crypt remote in front of the storage:

1. Run `rclone config` again. Make a new remote named `secret`, of type Encrypt/Decrypt a remote, with `backups:my-ri-backups` as the remote to encrypt.
2. Choose a password, and keep it with your recovery key. Without it, these backups can't be opened.
3. In the command, write `secret:` in place of `backups:my-ri-backups`.

To restore, copy from `secret:` the same way, and rclone decrypts it as it copies.

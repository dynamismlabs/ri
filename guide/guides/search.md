---
title: Search
description: Ri finds your tasks, notes and captures by what they mean as well as by their words, with a model that runs on your own computer.
---

You rarely remember the exact words you wrote. Search by meaning finds "Book the dentist" when you type "teeth cleaning", and "Renew the lease" when you ask about the apartment. Your agents use the same search when they look for context, so they find what you meant too.

Ri searches two ways at once, by meaning and by keyword, and puts the records both ways find first. Exact words still work exactly.

## It sets itself up

There's nothing to turn on and no key to add. The first time your Ri starts, it downloads a small model, about 210 MB, in the background. Until the download finishes, search uses keywords. Then Ri reads each of your tasks, notes and captures once to index it, newest first, and keeps the index current as you work. A change you make is searchable by meaning within seconds.

The model is EmbeddingGemma, from Google. It runs on the computer that runs your Ri, so your records never leave it for search, and it costs nothing. Ri checks the download before using it, and keeps it out of your backups, since it can always be downloaded again.

To see where things stand, open **Settings**, then **Search**. It says whether search is using meaning yet, how the download is going and how many records are indexed.

## Which computers can run it

Macs with Apple silicon, Windows, and Linux on Intel or ARM processors all run the model. Intel Macs can't, so on an Intel Mac search uses keywords unless you choose another provider, below.

The model needs about 600 MB of memory while it works. It loads when there's something to index or search, and unloads after five quiet minutes.

## Use another provider

If you'd rather use a different model, for example OpenAI's or one you run yourself with Ollama or LM Studio, open **Settings**, then **Search**, and choose **Another provider**. Give its address, the model's name and an API key if it needs one. Ri checks that the provider answers before switching. Any service that offers the OpenAI embeddings API works.

With another provider, the text of each task, note and capture is sent to it to be indexed, and each search sends what you typed. Choose a provider you trust with that.

Switching either way indexes every record again in the background. Keyword search keeps working while it does, and search by meaning covers more records as the indexing goes. Going back to **On this computer** downloads the model again if it isn't there.

## Teams

A team searches by keyword. Search by meaning runs in each person's own Ri, over their own records.

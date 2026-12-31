# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

*(inferred from the repository and the owner's session — single-operator tool)*
One person running their own music server at home: they paste or search for a song, pull an MP3 with correct
tags and cover art, and drop it into their Navidrome library so every device in the house can play it.
They are at a desk, on the same LAN (or Tailscale) as the server, often queueing a whole playlist in one go.

## Product Purpose

Solora turns a Spotify link or a search query into tagged MP3 files in a self-hosted Navidrome library.
It exists because the owner wants their own collection, not a subscription: inspect a playlist, download the
tracks, sync them, trigger a library scan, done. Success is a full playlist queued once and finished
without babysitting, and a library that plays everywhere afterwards.

## Positioning

Everything happens on the machine that holds the music: the browser drives yt-dlp/ffmpeg locally, tags the
files with ID3 metadata, writes them straight into the Navidrome folder and asks Navidrome to rescan. No
account, no cloud, no third party holding the library. Tagging + library sync + playback bridge in one
self-hosted page is the part a hosted downloader cannot copy.

## Operating Context

- Run locally with `node main.js` (port 3000), usually left running while working on the library.
- Navidrome reachable over the LAN or Tailscale (`http://<host>:4533`, the Subsonic API).
- Music folder is a local path or an SMB share (`/music` inside Docker, `\\host\Music` on Windows).
- The owner uses it in bursts: a big playlist job, then closed. Console output doubles as the job's log.
- Optional read-only stream bridge so a phone can play from the same machine over HTTPS.

## Capabilities and Constraints

- Playlist/album/track inspection via Spotify's public embed data (up to 900 tracks).
- Search that needs no Spotify account: iTunes, Deezer, YouTube (`auto` merges iTunes + Deezer).
- Downloads through yt-dlp with ffmpeg, 6 in parallel, optional spotdl fallback, ID3v2 tagging.
- Batch ZIP download, direct Navidrome sync, and a Subsonic `startScan` trigger.
- Existing implementation: vanilla HTML/CSS/JS served by Express (`public/`), no build step, no framework.
- Terminology in use: Inspect, Search, Download MP3, Sync to Navidrome, Stream Bridge, Activity Log.

## Brand Commitments

- Name **Solora**, sun mark in `public/solora-icon.jpg`, tagline "Inspect • Download • Navidrome Sync".
- Voice: plain, terse, operator-facing. No marketing tone.
- The incumbent look is a dark card UI with a yellow accent. Treat it as evidence of the current product,
  not as a fixed brand constraint — the owner has asked for a full rework.

## Evidence on Hand

- `public/index.html`, `public/style.css`, `public/app.js` — the whole incumbent interface.
- `public/solora-icon.jpg` — the only brand asset.
- `README.md` — feature list, prerequisites, env vars.
- No screenshots, testimonials, pricing, or marketing copy exist, and none should be invented.

## Product Principles

1. The library is the user's; the page is only a way in.
2. One clear path per job: inspect, pick, download, sync — never a wizard.
3. Show the real state of the work (what is downloading, what failed, why).
4. Nothing that needs an account to do a job the page can do itself.
5. It must keep working on a bad home connection: retry, fall back, say what happened.

## Accessibility & Inclusion

*(not established by the owner; treat WCAG AA contrast, keyboard operation and visible focus as the floor)*

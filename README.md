# ☀️ Solora

> Spotify playlist inspector and downloader with direct browser downloads and seamless Navidrome sync.

---

## ⚡ Features

- **Full Playlist Support** — inspects up to 900 tracks per playlist using Spotify's internal spclient API, bypassing the 100-track embed limit
- **Instant Metadata** — per-track 640×640 album art, artist, album, release year via Spotify oEmbed (batches of 10)
- **Real-Time SSE Progress** — live `yt-dlp` download metrics streamed to the browser, no polling
- **High-Fidelity MP3 Tagging** — ID3v2 tags (title, artist, album, year, cover art) embedded via `node-id3`
- **Batch ZIP Download** — select any tracks, download as a single `.zip`
- **Navidrome Direct Sync** — download tagged MP3s straight to your music library folder; triggers an automatic library scan via the Subsonic API
- **6× Parallel Downloads** — concurrent yt-dlp workers for both ZIP and Navidrome jobs
- **Add Individual Tracks** — append any Spotify track URL to the current list on the fly
- **Credential-Free Track Search** — search iTunes, Deezer and YouTube straight from the UI with **no Spotify account or developer credentials needed**. Pick a source (or "All sources" to merge iTunes + Deezer), then + Add / Download MP3 / Sync to Navidrome.
- **Optional Spotify Search** — add `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` only if you want the Spotify source in the dropdown
- **Auto-filled Settings** — the server reports its own config (`/api/config`), so Navidrome URL/user, music dir, bridge state and the default search source are filled in for you and stay editable; "↺ Reset to defaults" clears your overrides
- **Tool Detection** — yt-dlp / ffmpeg are detected on PATH *and* in the usual Windows install folders (winget, scoop, chocolatey, pip), with a clear warning in the UI when something is missing
- **Visual Status** — green glow = downloaded to browser, blue glow = synced to Navidrome
- **Stream Bridge** — secure, read-only audio streaming bridge: proxy Navidrome audio over HTTPS via `GET /bridge/stream/:id` and `GET /bridge/tracks`, protected by `BRIDGE_TOKEN`, rate-limited, GET-only, exposing no Navidrome admin/write routes

---

## 🛠️ Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | v18+ (v20 recommended) | |
| yt-dlp | latest | must be in system `PATH` |
| ffmpeg | any recent | required by yt-dlp for MP3 conversion, must be in `PATH` |

Install yt-dlp:
```bash
# Windows
winget install yt-dlp

# macOS / Linux
brew install yt-dlp
```

---

## 🚀 Quick Start

```bash
git clone https://github.com/your-username/Solora-Web.git
cd Solora-Web
npm install
node main.js        # or: npm start
```

Open `http://localhost:3000` in your browser.

---

## ⚙️ Environment Variables (`.env`)

All variables are optional — everything can also be configured in the web UI.

```ini
PORT=3000

# Server-side default music directory for Navidrome sync
# Can be a local path or a UNC path (\\server\Music)
NAVIDROME_DIR=

# Navidrome server URL — triggers auto library scan after sync
NAVIDROME_URL=http://localhost:4533
NAVIDROME_USER=
NAVIDROME_PASSWORD=

# Token-based auth (optional alternative to password)
NAVIDROME_TOKEN=
NAVIDROME_SALT=

# ── App password (required on every /api and /bridge request) ────────
# Set this before exposing Solora publicly (tunnel, reverse proxy, etc.).
# Send it as Authorization: Bearer <password> or Basic <user>:<password>.
# Leave blank → all /api and /bridge requests fail until configured.
SOLORA_PASSWORD=

# ── Stream Bridge (read-only public audio proxy) ─────────────────────
# Mounts GET /bridge/tracks and GET /bridge/stream/:id on this Solora instance.
# Proxies Navidrome's /rest/stream via a dedicated non-admin account — no admin
# or write routes are exposed. Protect with a strong BRIDGE_TOKEN.
BRIDGE_ENABLED=true
BRIDGE_TOKEN=change-me-to-a-secure-random-token
BRIDGE_MAX_CONCURRENT=4
# Optional separate public port (reverse-proxied). Empty = mounted under this app.
BRIDGE_PORT=

# Dedicated read-only Navidrome account used by the bridge
NAVIDROME_BRIDGE_USER=
NAVIDROME_BRIDGE_PASS=
NAVIDROME_BRIDGE_FOLDER_ID=

# ── Spotify Web API (Client Credentials — server-side only) ──────────
# Get these from https://developer.spotify.com/dashboard. Never expose them to the browser.
SEARCH_PROVIDER=auto   # auto | itunes | deezer | youtube | spotify
SPOTIFY_CLIENT_ID=      # optional, only for the spotify source
SPOTIFY_CLIENT_SECRET=

```

---

## 🔐 Authentication

All `/api` and `/bridge` routes require `SOLORA_PASSWORD` when exposed publicly:

- Set `SOLORA_PASSWORD` in `.env` (or the container env) and restart.
- Send it with every request as `Authorization: Bearer <password>`, or Basic `<user>:<password>` (e.g. `https://solora:pass@host/...`).
- The frontend Settings panel stores the password in session storage and attaches it to every API call automatically.
- Missing/invalid password → `401`; not configured → `500`.

---

## 📖 Usage

### 1. Configure (one-time, saved to localStorage)

Click **⚙ Settings** to expand the config panel:

| Field | What to enter |
|---|---|
| Solora Backend | Leave blank if running locally. Enter `http://host:3000` if remote. |
| Navidrome URL | e.g. `http://192.168.1.10:4533` — used to trigger library scans |
| Music Directory | Path where MP3s are written, e.g. `\\192.168.1.10\Music` or `/music` |
| Username / Password | Your Navidrome credentials. Click **Test** to verify. |

### 2. Inspect a Playlist or Track

Paste any public Spotify URL (track, album, or playlist) and click **Inspect**.

- Playlists up to 900 tracks are fully loaded
- Use **+ Add** to append individual track URLs to the current list

### 2b. Search Spotify (no URL needed)

Type a song, artist, or album in the **Search Spotify** bar (300ms debounce, Enter supported). Each result renders as a track card with quick actions:

- **+ Add** — adds the track to the current list (kept for batch ZIP / Navidrome sync)
- **Download MP3** — direct browser download via `/api/download-track`
- **🚀 Sync** — sends straight to Navidrome via `/api/send-to-navidrome`
- **▶ Stream via Bridge** — plays via the read-only bridge URL (if enabled in Settings)

All of this uses `GET /api/search` with Spotify's Client Credentials flow; `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` stay strictly server-side. If they aren't configured, the UI shows: *"Spotify Client ID/Secret not configured on the server."*

### 3. Download or Sync

- **Single track → browser**: click **Download MP3** on the card
- **Single track → Navidrome**: click the **🚀** button on the card
- **Batch → ZIP**: select tracks, click **⚡ Download ZIP** in the bottom bar
- **Batch → Navidrome**: select tracks, click **🚀 Send to Navidrome** in the bottom bar

Batch jobs run 6 tracks in parallel. Progress streams live via SSE.

### 4. Stream Bridge (public read-only audio)

In **Settings → Stream Bridge**:

| Field | What to enter |
|---|---|
| Enable Stream Bridge playback | Toggles the ▶ buttons on track cards |
| Public HTTPS bridge URL | e.g. `https://stream.yourdomain.com` (no trailing slash) |
| Bridge token | Your `BRIDGE_TOKEN` — required on every bridge request |

When enabled, clicking **▶** on any track plays audio through `GET /bridge/stream/:id?token=...`, which proxies Navidrome's Subsonic `/rest/stream`. All download and sync actions remain locked to your private Solora/Navidrome backend.

Server-side setup:

1. Create a **dedicated non-admin Navidrome account** for the bridge and set `NAVIDROME_BRIDGE_USER` / `NAVIDROME_BRIDGE_PASS` (falls back to the main Navidrome credentials).
2. Set `NAVIDROME_BRIDGE_FOLDER_ID` to the Navidrome music folder ID exposed via `GET /bridge/tracks`.
3. Set a strong `BRIDGE_TOKEN`. Requests are rate-limited (60/min per IP), max 4 concurrent streams (`BRIDGE_MAX_CONCURRENT`), and any non-GET method on `/bridge/*` is rejected with 405.
4. Expose the bridge publicly over HTTPS (reverse proxy or `BRIDGE_PORT` on a separate host). Never expose your main Navidrome instance directly.

---

## 🔌 API Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/api/metadata` | GET | Full track list (up to 900) with cover art and release year |
| `/api/download-track` | GET | Single track download, streamed to browser |
| `/api/zip-start` | POST | SSE — concurrent downloads, emits per-track progress |
| `/api/zip-download/:token` | GET | Serves assembled ZIP after SSE job completes |
| `/api/send-to-navidrome` | POST | SSE — downloads tagged MP3s directly to music directory |
| `/api/navidrome-test` | POST | Tests Navidrome credentials and connectivity |
| `/api/search` | GET | Spotify track search (Client Credentials; creds from `SPOTIFY_CLIENT_ID`/`SPOTIFY_CLIENT_SECRET` or the Settings panel) |
| `/bridge/status` | GET | Bridge status (requires `BRIDGE_TOKEN`) |
| `/bridge/tracks` | GET | Read-only track list proxied from Navidrome (requires `BRIDGE_TOKEN`) |
| `/bridge/stream/:id` | GET | Read-only audio stream proxied from Navidrome (requires `BRIDGE_TOKEN`) |

---

## 📝 License

MIT — designed for personal media archiving and self-hosted streaming.

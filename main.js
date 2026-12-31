import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { Readable } from 'stream';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const archiver = require('archiver');
const NodeID3 = require('node-id3');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';

// ─────────────────────────────────────────────
// External binary resolution (yt-dlp, ffmpeg, spotdl)
// Looks on PATH first, then in the usual Windows install locations, so a
// fresh machine that installed via winget/scoop/pip still works.
// ─────────────────────────────────────────────
const TOOL_CACHE = new Map();

function findExecutable(name) {
  if (TOOL_CACHE.has(name)) return TOOL_CACHE.get(name);
  const isWin = process.platform === 'win32';
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const extraDirs = isWin
    ? [
        path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links'),
        path.join(process.env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin'),
        path.join(process.env.USERPROFILE || '', 'scoop', 'shims'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python313', 'Scripts'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'Scripts'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'Scripts'),
      ]
    : ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin'];

  let found = '';
  outer: for (const dir of [...dirs, ...extraDirs]) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) { found = candidate; break outer; }
      } catch (_) { /* ignore unreadable dirs */ }
    }
  }

  // winget installs into LOCALAPPDATA\Microsoft\WinGet\Packages\<pkg>\...\bin
  // (and adds that path to the user PATH, which only a fresh process sees).
  if (!found && isWin) {
    const pkgRoot = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
    found = searchDirForFile(pkgRoot, [name + '.exe', name + '.cmd', name], 4);
  }

  TOOL_CACHE.set(name, found);
  return found;
}

function searchDirForFile(root, targets, maxDepth) {
  const targetSet = new Set(targets.map(t => t.toLowerCase()));
  const walk = (dir, depth) => {
    if (depth < 0) return '';
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return ''; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && targetSet.has(entry.name.toLowerCase())) return full;
      if (entry.isDirectory()) {
        const nested = walk(full, depth - 1);
        if (nested) return nested;
      }
    }
    return '';
  };
  return walk(root, maxDepth);
}

// Returns the resolved path, or the bare name so spawn() surfaces a clear error.
function toolBin(name) {
  return findExecutable(name) || name;
}

// Navidrome Configuration (Optional server fallback default)
const NAVIDROME_DIR = process.env.NAVIDROME_DIR
  ? path.resolve(process.env.NAVIDROME_DIR)
  : '';

const NAVIDROME_URL = (process.env.NAVIDROME_URL || '').replace(/\/+$/, '');
const NAVIDROME_USER = process.env.NAVIDROME_USER || '';
const NAVIDROME_PASSWORD = process.env.NAVIDROME_PASSWORD || '';
const NAVIDROME_TOKEN = process.env.NAVIDROME_TOKEN || '';
const NAVIDROME_SALT = process.env.NAVIDROME_SALT || '';

// ─────────────────────────────────────────────
// Config: Read-only audio stream bridge
// Proxies Navidrome's Subsonic /rest/stream using a dedicated
// non-admin account (NAVIDROME_BRIDGE_USER/PASS, falls back to the
// main NAVIDROME_USER/PASSWORD). Never exposes admin/write routes.
// ─────────────────────────────────────────────
const BRIDGE_ENABLED = process.env.BRIDGE_ENABLED === 'true';
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN || '';
const BRIDGE_PORT = process.env.BRIDGE_PORT || '';
const BRIDGE_MAX_CONCURRENT = Math.max(1, parseInt(process.env.BRIDGE_MAX_CONCURRENT || '4', 10));

const NAVIDROME_BRIDGE_USER = process.env.NAVIDROME_BRIDGE_USER || NAVIDROME_USER || '';
const NAVIDROME_BRIDGE_PASS = process.env.NAVIDROME_BRIDGE_PASS || NAVIDROME_PASSWORD || '';

const bridgeRateMap = new Map(); // ip => { count, resetAt }
let bridgeActiveStreams = 0;

const BRIDGE_WINDOW_MS = 60 * 1000;
const BRIDGE_WINDOW_LIMIT = 60;

function bridgeRateLimit(ip) {
  const now = Date.now();
  const entry = bridgeRateMap.get(ip);
  if (!entry || now >= entry.resetAt) {
    bridgeRateMap.set(ip, { count: 1, resetAt: now + BRIDGE_WINDOW_MS });
    return true;
  }
  if (entry.count >= BRIDGE_WINDOW_LIMIT) return false;
  entry.count++;
  return true;
}

function bridgeTokenFromReq(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return req.query.token || '';
}

function requireBridgeToken(req, res, next) {
  if (!BRIDGE_ENABLED) return res.status(404).json({ error: 'Stream bridge is disabled on this server.' });
  const ip = req.ip || req.socket?.remoteAddress || '';
  if (!bridgeRateLimit(ip)) return res.status(429).json({ error: 'Too many bridge requests. Slow down.' });
  if (!BRIDGE_TOKEN) return res.status(500).json({ error: 'Bridge token is not configured on the server.' });
  const provided = bridgeTokenFromReq(req);
  if (!provided || provided.length !== BRIDGE_TOKEN.length || !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(BRIDGE_TOKEN))) {
    return res.status(401).json({ error: 'Invalid or missing bridge token (use Authorization: Bearer <token> or ?token=).' });
  }
  next();
}

// ─────────────────────────────────────────────
// App-level password auth — gates all /api and /bridge routes.
// Set SOLORA_PASSWORD in .env (or container env) before exposing publicly.
// Accepts Authorization: Bearer <password> or Basic <user>:<password> (query / Basic URL userinfo works too).
// ─────────────────────────────────────────────
const APP_PASSWORD = process.env.SOLORA_PASSWORD || '';

function equalConstantTime(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function appPasswordFromReq(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  if (header.toLowerCase().startsWith('basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep === -1) return '';
    return decoded.slice(sep + 1);
  }
  return '';
}

function requireAppPassword(req, res, next) {
  // No SOLORA_PASSWORD configured => run in open (local) mode instead of
  // breaking every request with a 500.
  if (!APP_PASSWORD) return next();
  const provided = appPasswordFromReq(req);
  if (!provided || !equalConstantTime(provided, APP_PASSWORD)) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  next();
}

// ─────────────────────────────────────────────
// Public runtime config (NO secrets) — lets the UI auto-fill obvious
// defaults (Navidrome URL/user, music dir, bridge state, search sources,
// missing tools) while the user can still override anything in Settings.
// Mounted before the password gate so the UI can know whether auth is needed.
// ─────────────────────────────────────────────
app.get('/api/config', (_req, res) => {
  res.json({
    authRequired: !!APP_PASSWORD,
    port: PORT,
    navidrome: {
      url: NAVIDROME_URL,
      user: NAVIDROME_USER,
      dir: NAVIDROME_DIR,
      hasPassword: !!NAVIDROME_PASSWORD,
    },
    bridge: {
      enabled: BRIDGE_ENABLED,
      hasToken: !!BRIDGE_TOKEN,
      maxConcurrent: BRIDGE_MAX_CONCURRENT,
    },
    search: {
      defaultSource: SEARCH_PROVIDER,
      sources: availableSearchSources(),
    },
    tools: {
      ytdlp: { available: !!findExecutable('yt-dlp'), path: findExecutable('yt-dlp') },
      ffmpeg: { available: !!findExecutable('ffmpeg'), path: findExecutable('ffmpeg') },
      spotdl: { available: !!findExecutable('spotdl') },
    },
  });
});

// Gate every /api and /bridge route before route-specific checks (e.g. BRIDGE_TOKEN).
app.use('/api', requireAppPassword);
app.use('/bridge', requireAppPassword);

// Reject every non-GET request on bridge routes.
app.all('/bridge/*', (req, res, next) => {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed. Bridge endpoints are read-only (GET).' });
  }
  next();
});

// Bridge status / info (read-only)
app.get('/bridge/status', requireBridgeToken, (_req, res) => {
  res.json({
    enabled: true,
    maxConcurrent: BRIDGE_MAX_CONCURRENT,
    activeStreams: bridgeActiveStreams,
  });
});

// GET /bridge/tracks — proxies Navidrome /rest/getMusicFolder (read-only)
app.get('/bridge/tracks', requireBridgeToken, async (req, res) => {
  const baseUrl = NAVIDROME_URL;
  if (!baseUrl) return res.status(400).json({ error: 'Navidrome URL is not configured on the server.' });

  const folderId = (req.query.folder || process.env.NAVIDROME_BRIDGE_FOLDER_ID || '').trim();
  if (!folderId) {
    return res.status(400).json({ error: 'Set NAVIDROME_BRIDGE_FOLDER_ID (or pass ?folder=) to expose a Navidrome music folder.' });
  }

  const auth = [];
  if (NAVIDROME_BRIDGE_USER) auth.push(`u=${encodeURIComponent(NAVIDROME_BRIDGE_USER)}`);
  if (NAVIDROME_BRIDGE_PASS) auth.push(`p=${encodeURIComponent(NAVIDROME_BRIDGE_PASS)}`);

  try {
    const url = `${baseUrl}/rest/getMusicFolder?v=1.16.1&c=Solora&f=json&${auth.join('&')}&id=${encodeURIComponent(folderId)}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return res.status(response.status).json({ error: `Navidrome returned ${response.status}` });
    const data = await response.json().catch(() => null);

    if (!data || data['subsonic-response']?.status !== 'ok') {
      const err = data?.['subsonic-response']?.error?.message || 'Failed to list bridge tracks';
      return res.status(400).json({ error: err });
    }

    const folder = data['subsonic-response'].musicFolder || {};
    const children = folder.child || [];
    const list = Array.isArray(children) ? children : [children];

    const tracks = list
      .filter(t => t && t.id)
      .map(t => ({
        id: t.id,
        title: t.title || 'Unknown Title',
        artist: t.artist || '',
        album: t.album || '',
        durationMs: parseInt(t.duration || '0', 10) || 0,
        coverArt: t.coverArt || '',
        contentType: t.contentType || 'audio/mpeg',
      }));

    return res.json({ folder: folder.name || folderId, count: tracks.length, tracks });
  } catch (err) {
    console.error('[Bridge] tracks error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error.' });
  }
});

// GET /bridge/stream/:id — proxies Navidrome /rest/stream (read-only audio)
app.get('/bridge/stream/:id', requireBridgeToken, async (req, res) => {
  const baseUrl = NAVIDROME_URL;
  if (!baseUrl) return res.status(400).json({ error: 'Navidrome URL is not configured on the server.' });

  if (bridgeActiveStreams >= BRIDGE_MAX_CONCURRENT) {
    return res.status(429).json({ error: 'Bridge is busy. Too many concurrent streams.' });
  }

  const auth = [];
  if (NAVIDROME_BRIDGE_USER) auth.push(`u=${encodeURIComponent(NAVIDROME_BRIDGE_USER)}`);
  if (NAVIDROME_BRIDGE_PASS) auth.push(`p=${encodeURIComponent(NAVIDROME_BRIDGE_PASS)}`);

  const streamUrl = `${baseUrl}/rest/stream?id=${encodeURIComponent(req.params.id)}&v=1.16.1&c=Solora&${auth.join('&')}`;
  const fwdHeaders = {};
  if (req.headers.range) fwdHeaders.Range = req.headers.range;

  bridgeActiveStreams++;
  let settled = false;
  const release = () => { if (!settled) { settled = true; bridgeActiveStreams--; } };

  try {
    const response = await fetch(streamUrl, { headers: fwdHeaders, signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      release();
      const text = await response.text().catch(() => '');
      return res.status(response.status).send(text || `Navidrome stream error ${response.status}`);
    }

    res.status(response.status);
    for (const key of ['content-type', 'content-range', 'content-length', 'accept-ranges']) {
      const val = response.headers.get(key);
      if (val) res.setHeader(key, val);
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length');

    const nodeStream = Readable.fromWeb(response.body);
    nodeStream.pipe(res);
    res.on('finish', release);
    res.on('close', () => { release(); try { nodeStream.destroy(); } catch (_) {} });
    nodeStream.on('error', () => { release(); try { res.end(); } catch (_) {} });
  } catch (err) {
    release();
    console.error('[Bridge] stream error:', err);
    if (!res.headersSent) res.status(502).json({ error: err.message || 'Failed to proxy audio stream.' });
  }
});

// Unknown bridge routes
app.all('/bridge/*', (_req, res) => {
  res.status(404).json({ error: 'Bridge route not found.' });
});

if (NAVIDROME_DIR && !fs.existsSync(NAVIDROME_DIR)) {
  try { fs.mkdirSync(NAVIDROME_DIR, { recursive: true }); } catch (e) {}
}

app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  maxAge: 0,
  lastModified: true,
  setHeaders: (res) => {
    // Never cache — ensures the browser always loads fresh code after edits
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  }
}));
app.use(express.json());
app.use(cors());

// Test Navidrome credentials & server connectivity
app.post('/api/navidrome-test', async (req, res) => {
  const { navidromeUrl, user, pass } = req.body;
  const baseUrl = (navidromeUrl || NAVIDROME_URL || '').replace(/\/+$/, '');
  const username = (user || NAVIDROME_USER || '').trim();
  const password = pass !== undefined && pass !== null ? pass : NAVIDROME_PASSWORD;

  if (!baseUrl) {
    return res.status(400).json({ success: false, message: 'Navidrome URL is not configured. Enter it in Settings (e.g. http://192.168.1.10:4533).' });
  }

  // Catch UNC paths (\\server\share) or plain directory paths being put in the URL field
  if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
    return res.status(400).json({ success: false, message: `"${baseUrl}" looks like a file path, not a URL. Navidrome URL should start with http:// (e.g. http://100.68.222.8:4533).` });
  }

  if (!username) {
    return res.status(400).json({ success: false, message: 'Please enter a Navidrome username.' });
  }

  try {
    let pingUrl = `${baseUrl}/rest/ping?v=1.16.1&c=Solora&f=json&u=${encodeURIComponent(username)}`;
    if (password) {
      pingUrl += `&p=${encodeURIComponent(password)}`;
    }

    const response = await fetch(pingUrl, { signal: AbortSignal.timeout(5000) });
    const data = await response.json().catch(() => null);

    if (data?.['subsonic-response']?.status === 'ok') {
      const serverVersion = data['subsonic-response']?.serverVersion || '';
      return res.json({ 
        success: true, 
        message: `Connected successfully! (Navidrome ${serverVersion})` 
      });
    } else {
      const err = data?.['subsonic-response']?.error?.message || 'Invalid username or password';
      return res.status(401).json({ success: false, message: err });
    }
  } catch (err) {
    return res.status(500).json({ success: false, message: `Could not reach Navidrome: ${err.message}` });
  }
});

// ─────────────────────────────────────────────
// Helper: Upgrade Spotify cover art to maximum available resolution (720p / 1600p Ultra HD)
// ─────────────────────────────────────────────
function upgradeSpotifyCoverUrl(url) {
  if (!url || typeof url !== 'string') return '';
  // Upgrade tracks/albums to Ultra HD (1600x1600: 82c1)
  if (url.includes('ab67616d0000')) {
    return url.replace(/ab67616d0000(1e02|4851|b273)/, 'ab67616d000082c1');
  }
  // Upgrade artist/single headers to Ultra HD (1600x1600: 82c1)
  if (url.includes('ab6761610000')) {
    return url.replace(/ab6761610000(1e02|4851|b273)/, 'ab676161000082c1');
  }
  // Upgrade podcast/episode covers to max quality (640x640: ba8a)
  if (url.includes('ab6765630000')) {
    return url.replace(/ab6765630000(5f1f|f68d)/, 'ab6765630000ba8a');
  }
  return url;
}

function pickHighestResolutionImage(sources) {
  if (!sources || !Array.isArray(sources) || sources.length === 0) return '';
  // Sort descending by resolution dimensions
  const sorted = [...sources].sort((a, b) => {
    const dimA = (a.maxWidth || a.maxHeight || a.width || a.height || 0);
    const dimB = (b.maxWidth || b.maxHeight || b.width || b.height || 0);
    return dimB - dimA;
  });
  const bestUrl = sorted[0]?.url || sources[0]?.url || '';
  return upgradeSpotifyCoverUrl(bestUrl);
}

// ─────────────────────────────────────────────
// Helper: Fetch per-track metadata (cover art, year, album) via oEmbed + embed page
// Operates in parallel batches; fills trackImageMap and trackYearMap in-place.
// ─────────────────────────────────────────────
async function fetchTrackMetaBatch(trackIds, trackImageMap, trackYearMap, collectionCoverArt) {
  const BATCH_SIZE = 10;
  for (let i = 0; i < trackIds.length; i += BATCH_SIZE) {
    const batch = trackIds.slice(i, i + BATCH_SIZE);
    await Promise.all(batch.map(async (trackId) => {
      try {
        // oEmbed → thumbnail (fast, no auth needed)
        const oembedRes = await fetch(
          `https://open.spotify.com/oembed?url=https://open.spotify.com/track/${trackId}`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (oembedRes.ok) {
          const oembedData = await oembedRes.json();
          if (oembedData.thumbnail_url) {
            const hdCover = upgradeSpotifyCoverUrl(oembedData.thumbnail_url);
            trackImageMap.set(trackId, hdCover);
          }
        }

        // Embed page → release year + album name
        const trackEmbedRes = await fetch(`https://open.spotify.com/embed/track/${trackId}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' },
          signal: AbortSignal.timeout(8000)
        });
        if (trackEmbedRes.ok) {
          const trackHtml = await trackEmbedRes.text();
          const trackScript = trackHtml.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
          if (trackScript) {
            const trackData = JSON.parse(trackScript[1]);
            const trackEntity = trackData.props?.pageProps?.state?.data?.entity;
            const releaseDate = trackEntity?.releaseDate?.isoString || '';
            if (releaseDate) trackYearMap.set(trackId, releaseDate.substring(0, 4));
            if (trackEntity?.album?.name) {
              trackImageMap.set(`album:${trackId}`, trackEntity.album.name);
            }
          }
        }
      } catch (_) { /* silent fallback per track */ }
    }));
  }
}

// ─────────────────────────────────────────────
// Helper: Use Spotify's spclient API to get ALL track URIs for a playlist.
// Requires the anonymous access token embedded in the Spotify embed page HTML.
// Returns an array of track objects: { uri, title, artist, durationMs }
// ─────────────────────────────────────────────
async function fetchAllPlaylistTracksViaSpclient(playlistId, accessToken) {
  const MAX_TRACKS = 900;
  const url = `https://spclient.wg.spotify.com/playlist/v2/playlist/${playlistId}`;
  const response = await fetch(url, {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'app-platform': 'WebPlayer',
      'spotify-app-version': '1.0.0'
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`spclient returned ${response.status}`);
  }

  const data = await response.json();

  // spclient returns { contents: { items: [{ uri, attributes: { ... } }, ...] } }
  const items = data?.contents?.items || [];
  const tracks = [];

  for (const item of items) {
    if (tracks.length >= MAX_TRACKS) break;
    const uri = item?.uri || '';
    if (!uri.startsWith('spotify:track:')) continue; // skip local files, episodes, etc.

    const attrs = item?.attributes || {};
    tracks.push({
      uri,
      title: attrs.name || '',
      artist: attrs.artistNames?.join(', ') || '',
      durationMs: attrs.duration || 0,
    });
  }

  return tracks;
}

// ─────────────────────────────────────────────
// 1. Spotify Metadata Endpoint
// ─────────────────────────────────────────────
app.get('/api/metadata', async (req, res) => {
  const { url } = req.query;
  if (!url || !url.includes('spotify.com')) {
    return res.status(400).json({ error: 'Please provide a valid Spotify URL.' });
  }

  try {
    const match = url.match(/spotify\.com\/(track|album|playlist|episode|show)\/([a-zA-Z0-9]+)/);
    if (!match) return res.status(400).json({ error: 'Could not parse Spotify entity ID from URL.' });

    const [, type, id] = match;
    const embedUrl = `https://open.spotify.com/embed/${type}/${id}`;

    const response = await fetch(embedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' }
    });
    if (!response.ok) return res.status(response.status).json({ error: 'Failed to fetch Spotify embed.' });

    const html = await response.text();
    const scriptMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!scriptMatch) return res.status(500).json({ error: 'Failed to extract Spotify data.' });

    const parsed = JSON.parse(scriptMatch[1]);
    const entity = parsed.props?.pageProps?.state?.data?.entity;
    if (!entity) return res.status(404).json({ error: 'No entity found in Spotify response.' });

    // Anonymous access token — try multiple locations Spotify has used across versions
    const accessToken = parsed.props?.pageProps?.accessToken
      || parsed.props?.pageProps?.state?.accessToken
      || parsed.props?.pageProps?.nonce
      || (() => {
           // Regex fallback: "accessToken":"BQC5na..."
           const m = html.match(/"accessToken"\s*:\s*"([^"]{50,})"/);
           return m ? m[1] : '';
         })()
      || '';

    // Collection-level cover art — pick highest resolution image and upgrade to HD
    let coverArt = pickHighestResolutionImage(entity.visualIdentity?.image || entity.coverArt?.sources);
    if (!coverArt && entity.images?.length) {
      coverArt = pickHighestResolutionImage(entity.images);
    }

    const collectionTitle = entity.title || entity.name || 'Untitled';
    const embedTrackList  = Array.isArray(entity.trackList) ? entity.trackList : [];

    // ── Episode: single podcast episode ──
    if (type === 'episode') {
      const releaseYear = entity.releaseDate?.isoString?.substring(0, 4) || '';
      const rawShowName = entity.podcastV2?.data?.name || entity.show?.name || entity.subtitle || '';
      const isPunctuation = s => /^[\s._\-–—•·*#~]+$/.test(s.trim());
      const cleanShow = (rawShowName && !isPunctuation(rawShowName)) ? rawShowName.trim() : '';
      const rawTitle = entity.title || entity.name || 'Unknown Episode';

      // Parse "Title - Artist" (or "Song - Sub - Artist")
      const dashMatch = rawTitle.match(/^(.*)\s*[-–—]\s*([^–—\-]+)$/);
      let title = rawTitle;
      let artist = cleanShow || 'Unknown Artist';

      if (dashMatch) {
        title = dashMatch[1].trim();
        artist = dashMatch[2].trim();
      }

      // Avoid showing junk like "." or duplicate artist as album
      const album = (cleanShow && cleanShow !== artist) ? cleanShow : '';

      const episodeTrack = {
        id,
        title,
        artist,
        subtitle:   artist,
        album,
        year:       releaseYear,
        durationMs: entity.duration || 0,
        previewUrl: entity.audioPreview?.url || null,
        spotifyUrl: `https://open.spotify.com/episode/${id}`,
        coverArt,
        isEpisode:  true
      };
      return res.json({ 
        type, 
        id, 
        title: episodeTrack.title, 
        subtitle: artist, 
        coverArt, 
        totalTracks: 1, 
        tracks: [episodeTrack] 
      });
    }

    // ── Show: podcast show (list of recent episodes) ──
    if (type === 'show') {
      const isPunctuation = s => /^[\s._\-–—•·*#~]+$/.test(s.trim());
      const cleanShow = (collectionTitle && !isPunctuation(collectionTitle)) ? collectionTitle.trim() : '';
      const episodes = embedTrackList.map((ep, idx) => {
        const epUri = ep.uri || '';
        const epId  = epUri.replace('spotify:episode:', '');
        const epTitle = ep.title || 'Unknown Episode';
        const dashMatch = epTitle.match(/^(.*)\s*[-–—]\s*([^–—\-]+)$/);
        const title = dashMatch ? dashMatch[1].trim() : epTitle;
        const artist = dashMatch ? dashMatch[2].trim() : (cleanShow || 'Unknown Show');
        const album = (cleanShow && cleanShow !== artist) ? cleanShow : '';

        return {
          id:         epId || `ep-${idx}`,
          title,
          artist,
          subtitle:   artist,
          album,
          year:       '',
          durationMs: ep.duration || 0,
          previewUrl: ep.audioPreview?.url || null,
          spotifyUrl: epId ? `https://open.spotify.com/episode/${epId}` : '',
          coverArt,
          isEpisode:  true
        };
      });
      return res.json({ type, id, title: collectionTitle, subtitle: cleanShow || '', coverArt, totalTracks: episodes.length, tracks: episodes });
    }

    // ── For playlists: try spclient to get full track list (up to 900) ──
    let rawTrackList = embedTrackList; // fallback to embed's 100
    if (type === 'playlist' && accessToken) {
      try {
        console.log(`[Solora] Fetching full playlist via spclient (token: ${accessToken.substring(0, 20)}...)`);
        const spTracks = await fetchAllPlaylistTracksViaSpclient(id, accessToken);
        if (spTracks.length > embedTrackList.length) {
          console.log(`[Solora] spclient returned ${spTracks.length} tracks (embed had ${embedTrackList.length})`);
          // Convert spclient format → embed-style objects so the rest of the code is unchanged
          rawTrackList = spTracks.map(sp => ({
            uri: sp.uri,
            title: sp.title,
            subtitle: sp.artist,
            duration: sp.durationMs,
            audioPreview: null,
          }));
        } else {
          console.log(`[Solora] spclient returned ${spTracks.length} tracks — using embed list`);
        }
      } catch (spErr) {
        console.warn('[Solora] spclient fallback failed, using embed list:', spErr.message);
      }
    }

    // ── Fetch per-track metadata (cover art, year, album name) via oEmbed ──
    const trackImageMap = new Map();
    const trackYearMap  = new Map();

    if (rawTrackList.length > 0) {
      const validTrackIds = rawTrackList
        .map(t => (t.uri || '').replace('spotify:track:', ''))
        .filter(Boolean);
      await fetchTrackMetaBatch(validTrackIds, trackImageMap, trackYearMap, coverArt);
    }

    // ── Build final track array ──
    let tracks = [];
    if (rawTrackList.length > 0) {
      tracks = rawTrackList.map((t, idx) => {
        const trackUri = t.uri || '';
        const trackId  = trackUri.replace('spotify:track:', '');
        const trackCover = trackImageMap.get(trackId) || coverArt;
        const trackYear  = trackYearMap.get(trackId)  || '';
        const trackAlbum = trackImageMap.get(`album:${trackId}`) || (type === 'album' ? collectionTitle : '');
        return {
          id: trackId || `track-${idx}`,
          title:  t.title    || 'Unknown Title',
          artist: t.subtitle || entity.subtitle || 'Unknown Artist',
          subtitle: t.subtitle || '',
          album: trackAlbum,
          year: trackYear,
          durationMs: t.duration || 0,
          previewUrl: t.audioPreview?.url || null,
          spotifyUrl: trackId ? `https://open.spotify.com/track/${trackId}` : '',
          coverArt: trackCover
        };
      });
    } else {
      // Single track
      const releaseYear = entity.releaseDate?.isoString ? entity.releaseDate.isoString.substring(0, 4) : '';
      const isPunctuation = s => /^[\s._\-–—•·*#~]+$/.test(s.trim());
      const rawTitle = entity.title || entity.name || 'Unknown Title';
      let title = rawTitle;
      let rawArtist = entity.subtitle || entity.artists?.map(a => a.name).join(', ') || '';
      let artist = (rawArtist && !isPunctuation(rawArtist)) ? rawArtist.trim() : '';

      // If artist was punctuation/empty and title has " - ", extract artist from title
      if (!artist || artist === 'Unknown Artist') {
        const dashMatch = rawTitle.match(/^(.*)\s*[-–—]\s*([^–—\-]+)$/);
        if (dashMatch) {
          title = dashMatch[1].trim();
          artist = dashMatch[2].trim();
        } else {
          artist = 'Unknown Artist';
        }
      }

      const rawAlbum = entity.album?.name || '';
      const album = (rawAlbum && !isPunctuation(rawAlbum)) ? rawAlbum.trim() : '';

      tracks = [{
        id,
        title,
        artist,
        subtitle: artist,
        album,
        year: releaseYear,
        durationMs: entity.duration || 0,
        previewUrl: entity.audioPreview?.url || null,
        spotifyUrl: `https://open.spotify.com/track/${id}`,
        coverArt
      }];
    }

    return res.json({ type, id, title: collectionTitle, subtitle: entity.subtitle || '', coverArt, totalTracks: tracks.length, tracks });
  } catch (err) {
    console.error('[Solora] Metadata error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error.' });
  }
});

// ─────────────────────────────────────────────
// Helper: Fallback download via spotdl
// Used when yt-dlp produces no file (bot-detection / 429)
// ─────────────────────────────────────────────
function downloadWithSpotdl(trackInfo, targetDir, activeProcesses) {
  return new Promise((resolve, reject) => {
    const spotifyUrl = trackInfo.spotifyUrl || '';
    if (!spotifyUrl) return reject(new Error('No Spotify URL for spotdl fallback'));

    console.log(`[spotdl] Falling back for: ${trackInfo.title} — ${trackInfo.artist}`);

    const args = [
      'download',
      spotifyUrl,
      '--output', path.join(targetDir, '{title}.{output-ext}'),
      '--format', 'mp3',
      '--bitrate', '320k',
      '--overwrite', 'skip',
      '--log-level', 'ERROR',
    ];

    const proc = spawn(toolBin('spotdl'), args);
    if (activeProcesses) activeProcesses.push(proc);

    let stderr = '';
    let stdout = '';
    let timedOut = false;
    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    // Hard timeout so spotdl can't hang forever on bot-blocked tracks
    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill('SIGKILL'); } catch (_) {}
    }, 90_000);

    proc.on('close', (code, signal) => {
      clearTimeout(timer);
      if (activeProcesses) {
        const idx = activeProcesses.indexOf(proc);
        if (idx !== -1) activeProcesses.splice(idx, 1);
      }
      if (timedOut) return reject(new Error('spotdl timed out after 90s (likely YouTube bot-block)'));
      if (signal) return reject(new Error(`spotdl killed by signal ${signal}`));
      if (code !== 0) {
        const errMsg = stderr.slice(-300).trim() || stdout.slice(-300).trim() || 'Unknown spotdl error';
        return reject(new Error(`spotdl exited ${code}: ${errMsg}`));
      }

      // Find the MP3 spotdl wrote
      try {
        const mp3s = fs.readdirSync(targetDir).filter(f => f.toLowerCase().endsWith('.mp3'));
        if (mp3s.length > 0) {
          const title = (trackInfo.title || '').toLowerCase();
          const best = mp3s.find(f => f.toLowerCase().includes(title)) || mp3s[0];
          return resolve({ mp3Path: path.join(targetDir, best) });
        }
      } catch (_) {}

      reject(new Error('spotdl produced no MP3 file'));
    });

    proc.on('error', err => {
      clearTimeout(timer);
      if (activeProcesses) {
        const idx = activeProcesses.indexOf(proc);
        if (idx !== -1) activeProcesses.splice(idx, 1);
      }
      reject(err);
    });
  });
}

// ─────────────────────────────────────────────
// Helper: Download one track via yt-dlp + tag with node-id3
// Falls back to spotdl if yt-dlp produces no file.
// Returns: { mp3Path }
// ─────────────────────────────────────────────
function downloadTrackWithYtDlp(trackInfo, targetDir, activeProcesses, onProgress) {
  return new Promise(async (resolve, reject) => {
    const title   = (trackInfo.title  || 'Unknown Title').trim();
    const artist  = (trackInfo.artist || 'Unknown Artist').trim();
    const subtitle = trackInfo.subtitle || '';
    const album   = trackInfo.album   || '';
    const year    = trackInfo.year    || '';
    const coverArt = trackInfo.coverArt || '';

    // Sanitize for Windows filenames
    const sanitize = s => s.replace(/[\/\\?%*:|"<>]/g, '').trim();
    let cleanTitle  = sanitize(title) || 'Unknown Title';
    const cleanArtist = sanitize(artist);

    // Remove trailing artist if present in the title (e.g. "Song - Artist" or "Song -Artist")
    if (cleanArtist) {
      const artistPattern = new RegExp(`\\s*-\\s*${cleanArtist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      cleanTitle = cleanTitle.replace(artistPattern, '').trim() || cleanTitle;
    }

    const baseName    = cleanTitle;

    // Detect podcast episodes by spotifyUrl or explicit flag
    const isEpisode = !!(trackInfo.isEpisode || (trackInfo.spotifyUrl || '').includes('/episode/'));
    // If the track came from a YouTube search result, download that exact
    // video instead of searching once more (faster + no wrong matches).
    const directUrl = trackInfo.youtubeUrl || '';
    const searchQuery = directUrl || (isEpisode
      ? `ytsearch1:${cleanTitle} ${cleanArtist}`
      : `ytsearch1:${cleanTitle} ${cleanArtist} audio`);

    // Use native path separators — yt-dlp handles them fine on Windows
    const outputTemplate = path.join(targetDir, `${baseName}.%(ext)s`);
    const finalMp3Path   = path.join(targetDir, `${baseName}.mp3`);

    // Build yt-dlp args — use cookies.txt if present (fixes YouTube bot-detection)
    const cookiesPath = path.join(__dirname, 'cookies.txt');
    const hasCookies  = fs.existsSync(cookiesPath);

    const args = [
      '--extract-audio',
      '--audio-format', 'mp3',
      '--audio-quality', '0',
      '--no-playlist',
      '--no-warnings',
      '--newline',
      '--socket-timeout', '30',
      ...(hasCookies ? ['--cookies', cookiesPath] : []),
      ...(findExecutable('ffmpeg') ? ['--ffmpeg-location', path.dirname(findExecutable('ffmpeg'))] : []),
      '-o', outputTemplate,
      searchQuery
    ];

    console.log(`[yt-dlp] Searching: ${searchQuery}`);
    if (!findExecutable('yt-dlp')) {
      return reject(new Error('yt-dlp is not installed. Install it and restart Solora (e.g. winget install yt-dlp, or pip install -U yt-dlp).'));
    }
    const proc = spawn(toolBin('yt-dlp'), args);
    if (activeProcesses) activeProcesses.push(proc);

    let stderr = '';
    let stdout = '';

    proc.stdout.on('data', d => {
      const chunk = d.toString();
      stdout += chunk;
      // Parse download progress lines like: [download]  46.0% of 4.32MiB ...
      const lines = chunk.split('\n');
      for (const line of lines) {
        const pctMatch = line.match(/\[download\]\s+([\d.]+)%/);
        if (pctMatch && onProgress) {
          onProgress(parseFloat(pctMatch[1]));
        }
      }
    });

    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('close', async (code, signal) => {
      if (activeProcesses) {
        const idx = activeProcesses.indexOf(proc);
        if (idx !== -1) activeProcesses.splice(idx, 1);
      }

      if (signal) {
        return reject(new Error(`yt-dlp killed by signal ${signal}`));
      }

      if (code !== 0) {
        const errMsg = stderr.slice(-300).trim() || stdout.slice(-300).trim() || 'Unknown error';
        if (isEpisode) {
          return reject(new Error(`yt-dlp failed: ${errMsg.split('\n')[0]}`));
        }
        console.warn(`[yt-dlp] Exited ${code}: ${errMsg} — trying spotdl fallback`);
        try {
          const result = await downloadWithSpotdl(trackInfo, targetDir, activeProcesses);
          return resolve({ mp3Path: result.mp3Path, usedSpotdl: true });
        } catch (spotErr) {
          console.warn(`[spotdl] Fallback also failed: ${spotErr.message}`);
          return reject(new Error(`yt-dlp (${errMsg.split('\n')[0]}) and spotdl (${spotErr.message.split('\n')[0]}) both failed`));
        }
      }

      // Scan the target dir for the actual output file — yt-dlp may sanitize
      // the filename differently from our baseName prediction.
      let foundMp3 = null;
      try {
        const files = fs.readdirSync(targetDir);
        // Prefer exact match, then any new MP3 in the dir
        const mp3s = files.filter(f => f.toLowerCase().endsWith('.mp3'));
        if (mp3s.length > 0) {
          // Pick the one most similar to baseName, fallback to first
          const exact = mp3s.find(f => f.toLowerCase().startsWith(cleanTitle.toLowerCase()));
          foundMp3 = path.join(targetDir, exact || mp3s[0]);
        }
      } catch (_) {}

      if (!foundMp3) {
        if (isEpisode) {
          return reject(new Error('yt-dlp produced no audio file for episode'));
        }
        console.warn(`[yt-dlp] No MP3 found in ${targetDir} — trying spotdl fallback`);
        try {
          const result = await downloadWithSpotdl(trackInfo, targetDir, activeProcesses);
          return resolve({ mp3Path: result.mp3Path, usedSpotdl: true });
        } catch (spotErr) {
          console.warn(`[spotdl] Fallback also failed: ${spotErr.message}`);
          return reject(new Error(`yt-dlp and spotdl both failed. yt-dlp: no file produced. spotdl: ${spotErr.message}`));
        }
      }

      const finalMp3Path = foundMp3;

      // Tag the MP3 with Spotify metadata
      try {
        const tags = {
          title,
          artist,
          album: album || title,
        };
        if (year)     tags.year    = year;
        if (subtitle) tags.comment = { language: 'eng', text: subtitle };

        if (coverArt) {
          try {
            const hdCoverArt = upgradeSpotifyCoverUrl(coverArt);
            const imgRes = await fetch(hdCoverArt);
            if (imgRes.ok) {
              const imgBuf = Buffer.from(await imgRes.arrayBuffer());
              tags.image = {
                mime: 'image/jpeg',
                type: { id: 3, name: 'front cover' },
                description: 'Cover',
                imageBuffer: imgBuf
              };
            }
          } catch (imgErr) {
            console.warn(`[Solora] Cover fetch failed for "${title}":`, imgErr.message);
          }
        }

        NodeID3.write(tags, finalMp3Path);
        console.log(`[yt-dlp] ✓ Tagged: ${path.basename(finalMp3Path)}`);
      } catch (tagErr) {
        console.warn(`[Solora] Tagging error for "${title}":`, tagErr.message);
      }

      resolve({ mp3Path: finalMp3Path, usedSpotdl: false });
    });

    proc.on('error', async (err) => {
      if (activeProcesses) {
        const idx = activeProcesses.indexOf(proc);
        if (idx !== -1) activeProcesses.splice(idx, 1);
      }
      console.warn(`[yt-dlp] Spawn failed: ${err.message} — trying spotdl fallback`);
      try {
        const result = await downloadWithSpotdl(trackInfo, targetDir, activeProcesses);
        return resolve({ mp3Path: result.mp3Path, usedSpotdl: true });
      } catch (spotErr) {
        reject(new Error(`yt-dlp spawn failed (${err.message}) and spotdl also failed (${spotErr.message})`));
      }
    });
  });
}

// ─────────────────────────────────────────────
// Helper: Set SSE headers and return send/keepalive helpers
// ─────────────────────────────────────────────
function setupSSE(res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (type, data) => {
    try { res.write(`data: ${JSON.stringify({ type, data })}\n\n`); } catch (_) {}
  };

  let closed = false;
  const keepAlive = setInterval(() => {
    if (closed) return;
    try { res.write(': keepalive\n\n'); } catch (_) {}
  }, 5000);

  res.on('close', () => {
    closed = true;
    clearInterval(keepAlive);
  });

  return { send, isClosed: () => closed };
}

// ─────────────────────────────────────────────
// 2. Individual Track Download (SSE progress stream)
// GET /api/download-track-sse?title=...&artist=...
// ─────────────────────────────────────────────
app.get('/api/download-track-sse', (req, res) => {
  const { title, artist, subtitle, album, year, coverArt, spotifyUrl, youtubeUrl } = req.query;
  if (!title) return res.status(400).send('Title required');

  const { send, isClosed } = setupSSE(res);
  const jobTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solora-single-'));
  const activeProcesses = [];

  // Kill the download process if the client cancels
  res.on('close', () => {
    activeProcesses.forEach(p => { try { p.kill('SIGKILL'); } catch (_) {} });
  });

  send('status', `Searching for "${title}" by ${artist || 'unknown'}...`);
  console.log(`[Solora] Individual download: ${title} - ${artist}`);

  const trackInfo = { title, artist: artist || '', subtitle, album, year, coverArt, spotifyUrl, youtubeUrl };

  downloadTrackWithYtDlp(trackInfo, jobTempDir, activeProcesses, (pct) => {
    if (!isClosed()) send('progress', { pct: Math.round(pct * 0.85) }); // scale to 85% for tagging step
  })
    .then(({ mp3Path, usedSpotdl }) => {
      if (isClosed()) return;
      if (usedSpotdl) send('fallback', { tool: 'spotdl', title });
      send('progress', { pct: 95 });
      send('status', 'Tagging complete. Preparing download...');

      // Helper guarantees mp3Path exists on resolve — but guard anyway
      if (!mp3Path || !fs.existsSync(mp3Path)) {
        send('error', 'Download produced no file (yt-dlp + spotdl both failed). Check cookies.txt for YouTube bot-detection.');
        return res.end();
      }

      const fileName = path.basename(mp3Path);
      const fileSize = fs.statSync(mp3Path).size;

      send('done', { fileName, size: fileSize });
      res.end();
    })
    .catch(err => {
      console.error('[Solora] Single download error:', err.message);
      if (!isClosed()) {
        send('error', err.message);
        res.end();
      }
      try { fs.rmSync(jobTempDir, { recursive: true, force: true }); } catch (_) {}
    });
});

// ─────────────────────────────────────────────
// 3. Serve the downloaded single track file
// GET /api/download-track?title=...&artist=...
// (Blocking endpoint — browser triggers this after SSE confirms done)
// ─────────────────────────────────────────────
app.get('/api/download-track', (req, res) => {
  const { title, artist, subtitle, album, year, coverArt, spotifyUrl, youtubeUrl } = req.query;
  if (!title) return res.status(400).send('Track title is required.');

  const jobTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solora-job-'));
  const activeProcesses = [];
  console.log(`[Solora] On-demand download: ${title} - ${artist || ''}`);

  // Kill the download process if the client aborts the request
  res.on('close', () => {
    activeProcesses.forEach(p => { try { p.kill('SIGKILL'); } catch (_) {} });
  });

  downloadTrackWithYtDlp({ title, artist: artist || '', subtitle, album, year, coverArt, spotifyUrl, youtubeUrl }, jobTempDir, activeProcesses)
    .then(({ mp3Path, usedSpotdl }) => {
      // Helper guarantees mp3Path exists on resolve
      if (!mp3Path || !fs.existsSync(mp3Path)) {
        throw new Error('Download produced no file (yt-dlp + spotdl both failed). Check cookies.txt for YouTube bot-detection.');
      }

      const fileName = path.basename(mp3Path);
      if (usedSpotdl) res.setHeader('X-Solora-Fallback', 'spotdl');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"`);
      res.setHeader('Content-Type', 'audio/mpeg');

      const readStream = fs.createReadStream(mp3Path);
      readStream.pipe(res);
      readStream.on('close', () => {
        try { fs.rmSync(jobTempDir, { recursive: true, force: true }); } catch (_) {}
      });
    })
    .catch(err => {
      console.error('[Solora] Download error:', err);
      try { fs.rmSync(jobTempDir, { recursive: true, force: true }); } catch (_) {}
      if (!res.headersSent) res.status(500).send(`Download failed: ${err.message}`);
    });
});

// ─────────────────────────────────────────────
// In-memory ZIP job store
// ─────────────────────────────────────────────
const zipJobs = new Map();

// ─────────────────────────────────────────────
// 4a. ZIP SSE progress stream
// POST /api/zip-start  body: { tracks: [...] }
// ─────────────────────────────────────────────
app.post('/api/zip-start', async (req, res) => {
  const { tracks } = req.body;
  if (!tracks || !Array.isArray(tracks) || tracks.length === 0) {
    return res.status(400).send('No tracks provided.');
  }

  const { send, isClosed } = setupSSE(res);
  const jobToken   = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const jobTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solora-zip-'));
  const activeProcesses = [];

  // Kill any running yt-dlp/spotdl processes if the client cancels
  res.on('close', () => {
    activeProcesses.forEach(p => { try { p.kill('SIGKILL'); } catch (_) {} });
  });

  send('status', `Starting download for ${tracks.length} track(s)...`);
  console.log(`[Zip] Job ${jobToken}: ${tracks.length} tracks`);

  try {
    const queue = [...tracks];
    const CONCURRENCY = 6;
    let completedCount = 0;

    const worker = async () => {
      while (queue.length > 0) {
        if (isClosed()) break;
        const track = queue.shift();
        if (!track?.title) continue;

        send('track_start', { id: track.id, title: track.title, artist: track.artist, total: tracks.length, completed: completedCount });
        send('log', `Downloading: ${track.title} - ${track.artist || ''}`);

        try {
          const result = await downloadTrackWithYtDlp(track, jobTempDir, activeProcesses, (pct) => {
            if (!isClosed()) {
              send('track_progress', { id: track.id, pct: Math.round(pct) });
            }
          });
          if (result?.usedSpotdl && !isClosed()) {
            send('fallback', { tool: 'spotdl', title: track.title });
          }
          completedCount++;
          send('track_done', { id: track.id, title: track.title, completed: completedCount, total: tracks.length });
          send('log', `✓ Done: ${track.title} (${completedCount}/${tracks.length})`);
        } catch (err) {
          completedCount++;
          send('track_fail', { id: track.id, title: track.title, completed: completedCount, total: tracks.length, error: err.message });
          send('log', `⚠ Failed: ${track.title}: ${err.message}`);
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, tracks.length) }, () => worker());
    await Promise.all(workers);

    const files = fs.readdirSync(jobTempDir).filter(f => /\.(mp3|m4a|flac|ogg|opus|wav)$/i.test(f));
    if (files.length === 0) {
      send('error', 'No tracks could be downloaded.');
      try { fs.rmSync(jobTempDir, { recursive: true, force: true }); } catch (_) {}
      return res.end();
    }

    zipJobs.set(jobToken, { dir: jobTempDir, files, createdAt: Date.now() });

    // Auto-expire after 10 minutes
    setTimeout(() => {
      if (zipJobs.has(jobToken)) {
        const job = zipJobs.get(jobToken);
        zipJobs.delete(jobToken);
        try { fs.rmSync(job.dir, { recursive: true, force: true }); } catch (_) {}
      }
    }, 10 * 60 * 1000);

    send('done', { token: jobToken, count: files.length });
    res.end();
  } catch (err) {
    console.error('[Zip] Error:', err);
    send('error', err.message);
    try { fs.rmSync(jobTempDir, { recursive: true, force: true }); } catch (_) {}
    res.end();
  }
});

// ─────────────────────────────────────────────
// 4b. ZIP download endpoint
// GET /api/zip-download/:token
// ─────────────────────────────────────────────
app.get('/api/zip-download/:token', async (req, res) => {
  const job = zipJobs.get(req.params.token);
  if (!job) return res.status(404).send('ZIP job not found or expired.');

  zipJobs.delete(req.params.token);

  res.attachment('Solora_Music_Bundle.zip');
  const archive = archiver('zip', { zlib: { level: 1 } });
  archive.on('error', err => {
    console.error('[Zip] Archive error:', err);
    if (!res.headersSent) res.status(500).send(err.message);
  });
  archive.pipe(res);

  job.files.forEach(file => {
    archive.file(path.join(job.dir, file), { name: file });
  });

  await archive.finalize();

  res.on('finish', () => {
    try { fs.rmSync(job.dir, { recursive: true, force: true }); } catch (_) {}
    console.log(`[Zip] Job ${req.params.token} served.`);
  });
});

// ─────────────────────────────────────────────
// 5. Send to Navidrome — SSE progress stream
// POST /api/send-to-navidrome  body: { tracks, destinationDir, navidromeUser, navidromePass, navidromeUrl }
// ─────────────────────────────────────────────
app.post('/api/send-to-navidrome', async (req, res) => {
  const { tracks, destinationDir, navidromeUser, navidromePass, navidromeUrl } = req.body;
  if (!tracks || !Array.isArray(tracks) || tracks.length === 0) {
    return res.status(400).send('No tracks provided.');
  }

  // If on Linux/Docker and client sends a Windows UNC path (e.g. \\100.68.222.8\Music) or drive letter, fall back to NAVIDROME_DIR
  let targetDir = NAVIDROME_DIR;
  if (destinationDir) {
    const isWindowsPath = /^[a-zA-Z]:|^\\\\/.test(destinationDir.trim());
    if (process.platform !== 'win32' && isWindowsPath && NAVIDROME_DIR) {
      targetDir = NAVIDROME_DIR;
    } else {
      targetDir = path.resolve(destinationDir);
    }
  }
  if (!targetDir) {
    return res.status(400).send('Please set your Navidrome Music Directory in the settings.');
  }

  if (!fs.existsSync(targetDir)) {
    try { fs.mkdirSync(targetDir, { recursive: true }); }
    catch (err) { return res.status(400).send(`Cannot create directory: ${targetDir} (${err.message})`); }
  }

  const { send, isClosed } = setupSSE(res);
  const activeProcesses = [];

  // Kill any running yt-dlp/spotdl processes if the client cancels
  res.on('close', () => {
    activeProcesses.forEach(p => { try { p.kill('SIGKILL'); } catch (_) {} });
  });

  send('status', `Sending ${tracks.length} track(s) to ${targetDir}...`);
  console.log(`[Navidrome] ${tracks.length} tracks → ${targetDir}`);

  const queue = [...tracks];
  const CONCURRENCY = 6;
  let succeeded = 0;
  let failed = 0;
  let completedCount = 0;

  const worker = async () => {
    while (queue.length > 0) {
      if (isClosed()) break;
      const track = queue.shift();
      if (!track?.title) continue;

      send('track_start', { id: track.id, title: track.title, artist: track.artist, total: tracks.length, completed: completedCount });
      send('log', `Downloading: ${track.title} - ${track.artist || ''}`);

      try {
        const result = await downloadTrackWithYtDlp(track, targetDir, activeProcesses, (pct) => {
          if (!isClosed()) send('track_progress', { id: track.id, pct: Math.round(pct) });
        });
        if (result?.usedSpotdl && !isClosed()) {
          send('fallback', { tool: 'spotdl', title: track.title });
        }
        succeeded++;
        completedCount++;
        send('track_done', { id: track.id, title: track.title, completed: completedCount, total: tracks.length });
        send('log', `✓ Done: ${track.title} (${completedCount}/${tracks.length})`);
      } catch (err) {
        failed++;
        completedCount++;
        send('track_fail', { id: track.id, title: track.title, completed: completedCount, total: tracks.length, error: err.message });
        send('log', `⚠ Failed: ${track.title}: ${err.message}`);
      }
    }
  };

  const workers = Array.from({ length: Math.min(CONCURRENCY, tracks.length) }, () => worker());
  await Promise.all(workers);

  // Trigger Navidrome library scan if credentials provided via UI or .env
  let scanTriggered = false;
  const user    = (navidromeUser || NAVIDROME_USER || '').trim();
  const pass    = (navidromePass !== undefined && navidromePass !== null && navidromePass !== '') ? navidromePass : NAVIDROME_PASSWORD;
  const baseUrl = (navidromeUrl  || NAVIDROME_URL  || '').replace(/\/+$/, '');

  if (baseUrl && user) {
    try {
      let scanUrl = `${baseUrl}/rest/startScan?v=1.16.1&c=Solora&f=json`;
      if (NAVIDROME_TOKEN && NAVIDROME_SALT) {
        scanUrl += `&u=${encodeURIComponent(user)}&t=${encodeURIComponent(NAVIDROME_TOKEN)}&s=${encodeURIComponent(NAVIDROME_SALT)}`;
      } else if (pass) {
        scanUrl += `&u=${encodeURIComponent(user)}&p=${encodeURIComponent(pass)}`;
      } else {
        scanUrl += `&u=${encodeURIComponent(user)}`;
      }

      console.log(`[Navidrome] Requesting library scan at ${scanUrl.replace(/p=[^&]+/, 'p=***')}`);
      const scanRes = await fetch(scanUrl, { signal: AbortSignal.timeout(6000) });
      const scanData = await scanRes.json().catch(() => null);
      if (scanRes.ok && scanData?.['subsonic-response']?.status === 'ok') {
        scanTriggered = true;
        send('log', '✓ Navidrome library scan started successfully');
      } else {
        const errorMsg = scanData?.['subsonic-response']?.error?.message || `HTTP ${scanRes.status}`;
        send('log', `⚠ Navidrome scan notice: ${errorMsg}`);
      }
    } catch (e) {
      console.warn('[Navidrome] Scan trigger failed:', e.message);
      send('log', `⚠ Navidrome scan trigger error: ${e.message}`);
    }
  }

  send('done', { succeeded, failed, total: tracks.length, scanTriggered, targetDir });
  await new Promise(r => setTimeout(r, 100));
  res.end();
});

// ─────────────────────────────────────────────
// Search — works WITHOUT any Spotify account / subscription.
//
// Providers (in order of preference):
//   itunes  : Apple iTunes Search API — no key, no login, no rate limit issues
//   deezer  : Deezer public API — no key, no login
//   youtube : yt-dlp ytsearch — no key, and it is the exact source we download from
//   spotify : OPTIONAL — only used when SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET exist
//
// Every provider is normalised to the same track shape used by the downloader:
//   { id, title, artist, album, year, durationMs, coverArt, externalUrl, source }
// ─────────────────────────────────────────────
const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || '';
const SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET || '';
const SEARCH_PROVIDER = (process.env.SEARCH_PROVIDER || 'auto').toLowerCase();

let spotifyAccessToken = '';
let spotifyTokenExpiresAt = 0;

function spotifyCredsAvailable() {
  return !!(SPOTIFY_CLIENT_ID && SPOTIFY_CLIENT_SECRET);
}

async function getSpotifyAccessToken(clientId, clientSecret) {
  const now = Date.now();
  const id = clientId || SPOTIFY_CLIENT_ID || '';
  const secret = clientSecret || SPOTIFY_CLIENT_SECRET || '';
  if (!id || !secret) {
    throw new Error('Spotify search is optional and needs a Client ID + Secret. Use iTunes, Deezer or YouTube instead.');
  }
  if (spotifyAccessToken && now < spotifyTokenExpiresAt - 60_000) return spotifyAccessToken;

  const auth = Buffer.from(`${id}:${secret}`).toString('base64');
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Spotify token request failed (${response.status}): ${text.slice(0, 200)}`);
  }

  const data = await response.json();
  spotifyAccessToken = data.access_token || '';
  spotifyTokenExpiresAt = now + (data.expires_in || 3600) * 1000;
  return spotifyAccessToken;
}

// ── Provider: iTunes (Apple Music catalogue, no credentials) ──
async function searchItunes(query, limit) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=${limit}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`iTunes returned ${response.status}`);
  const data = await response.json();

  return (data.results || [])
    .filter(r => r && (r.trackName || r.collectionName))
    .map(r => ({
      id: `itunes-${r.trackId || r.previewUrl}`,
      title: r.trackName || 'Unknown Title',
      artist: r.artistName || 'Unknown Artist',
      album: r.collectionName || '',
      year: (r.releaseDate || '').substring(0, 4),
      durationMs: r.trackTimeMillis || 0,
      // 100x100bb → 600x600bb gives crisp album art
      coverArt: (r.artworkUrl100 || '').replace(/\/100x100bb\./, '/600x600bb.'),
      externalUrl: r.trackViewUrl || '',
      source: 'itunes',
    }));
}

// ── Provider: Deezer (no credentials) ──
async function searchDeezer(query, limit) {
  const url = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Deezer returned ${response.status}`);
  const data = await response.json();
  if (data?.error) throw new Error(`Deezer error: ${data.error.message || 'unknown'}`);

  return (data.data || []).map(r => ({
    id: `deezer-${r.id}`,
    title: r.title || 'Unknown Title',
    artist: r.artist?.name || 'Unknown Artist',
    album: r.album?.title || '',
    year: '',
    durationMs: (r.duration || 0) * 1000,
    coverArt: r.album?.cover_xl || r.album?.cover_big || r.album?.cover_medium || '',
    externalUrl: r.link || '',
    source: 'deezer',
  }));
}

// ── Provider: YouTube via yt-dlp (no credentials, matches the download source) ──
function runProcessJson(bin, args, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let proc;
    try {
      proc = spawn(bin, args);
    } catch (err) {
      return reject(err);
    }
    const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} }, timeoutMs);
    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });
    proc.on('error', err => { clearTimeout(timer); reject(err); });
    proc.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr.slice(-200).trim() || `${bin} exited ${code}`));
      try { resolve(JSON.parse(stdout)); }
      catch (_) { reject(new Error('yt-dlp returned unparseable output')); }
    });
  });
}

async function searchYouTube(query, limit) {
  const bin = findExecutable('yt-dlp');
  if (!bin) throw new Error('yt-dlp is not installed, so YouTube search is unavailable.');
  const n = Math.max(1, Math.min(limit, 25));
  const json = await runProcessJson(bin, [
    '--dump-single-json',
    '--flat-playlist',
    '--no-warnings',
    '--skip-download',
    `ytsearch${n}:${query}`,
  ], 40_000);

  const entries = json?.entries || [];
  return entries
    .filter(e => e && e.id)
    .map(e => {
      const title = e.title || 'Unknown Title';
      // YouTube titles are usually "Artist - Song (Official Video)"
      let artist = e.channel || e.uploader || '';
      let cleanTitle = title;
      const dash = title.match(/^(.*?)\s[-–—]\s(.*)$/);
      if (dash) {
        artist = dash[1].trim();
        cleanTitle = dash[2].trim();
      }
      cleanTitle = cleanTitle.replace(/\((?:official\s*)?(?:music\s*)?(?:video|audio|lyrics?|hd|hq)\)/gi, '').trim() || title;
      return {
        id: `yt-${e.id}`,
        title: cleanTitle,
        artist: artist || 'Unknown Artist',
        album: '',
        year: '',
        durationMs: (e.duration || 0) * 1000,
        coverArt: e.thumbnails?.length ? e.thumbnails[e.thumbnails.length - 1].url : `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`,
        externalUrl: `https://www.youtube.com/watch?v=${e.id}`,
        // Used by the downloader to grab this exact video instead of re-searching
        youtubeUrl: `https://www.youtube.com/watch?v=${e.id}`,
        source: 'youtube',
      };
    });
}

// ── Provider: Spotify (optional, needs developer credentials) ──
function normalizeSpotifyTrack(track) {
  const album = track.album || {};
  const images = Array.isArray(album.images) ? album.images : [];
  const coverArt = images.length ? upgradeSpotifyCoverUrl(images[0].url || '') : '';
  const year = (album.release_date || '').substring(0, 4);
  return {
    id: `spotify-${track.id}`,
    title: track.name || 'Unknown Title',
    artist: ((track.artists || []).map(a => a.name).filter(Boolean).join(', ')) || 'Unknown Artist',
    album: album.name || '',
    year,
    durationMs: track.duration_ms || 0,
    coverArt,
    spotifyUrl: track.external_urls?.spotify || `https://open.spotify.com/track/${track.id}`,
    externalUrl: track.external_urls?.spotify || '',
    source: 'spotify',
  };
}

async function searchSpotifyApi(query, limit, clientId, clientSecret) {
  const token = await getSpotifyAccessToken(clientId, clientSecret);
  const response = await fetch(
    `https://api.spotify.com/v1/search?type=track&limit=${limit}&q=${encodeURIComponent(query)}`,
    { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) }
  );
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Spotify search failed (${response.status})${text ? ': ' + text.slice(0, 200) : ''}`);
  }
  const data = await response.json();
  return ((data.tracks || {}).items || []).map(normalizeSpotifyTrack);
}

// ── Source registry ──
function availableSearchSources() {
  const sources = [
    { id: 'itunes', label: 'iTunes / Apple Music', requiresAuth: false },
    { id: 'deezer', label: 'Deezer', requiresAuth: false },
  ];
  if (findExecutable('yt-dlp')) {
    sources.push({ id: 'youtube', label: 'YouTube (yt-dlp)', requiresAuth: false });
  }
  if (spotifyCredsAvailable()) {
    sources.push({ id: 'spotify', label: 'Spotify (dev credentials)', requiresAuth: true });
  }
  return sources;
}

async function searchWithProvider(name, query, limit, clientId, clientSecret) {
  switch (name) {
    case 'itunes':  return searchItunes(query, limit);
    case 'deezer':  return searchDeezer(query, limit);
    case 'youtube': return searchYouTube(query, limit);
    case 'spotify': return searchSpotifyApi(query, limit, clientId, clientSecret);
    default: throw new Error(`Unknown search source "${name}".`);
  }
}

function dedupeSearchResults(list) {
  const seen = new Set();
  const out = [];
  for (const t of list) {
    const key = `${(t.title || '').toLowerCase().trim()}|${(t.artist || '').toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

// GET /api/search?q=...&limit=...&source=auto|itunes|deezer|youtube|spotify
app.get('/api/search', async (req, res) => {
  const query = (req.query.q || '').trim();
  if (!query) return res.status(400).json({ error: 'Please provide a search query.' });

  let limit = parseInt(req.query.limit, 10) || 15;
  if (!Number.isFinite(limit) || limit < 1) limit = 15;
  if (limit > 50) limit = 50;

  const requested = (req.query.source || SEARCH_PROVIDER || 'auto').toLowerCase();
  const clientId = req.headers['x-spotify-client-id'] || '';
  const clientSecret = req.headers['x-spotify-client-secret'] || '';

  try {
    // Explicit source chosen by the user
    if (requested !== 'auto') {
      const tracks = await searchWithProvider(requested, query, limit, clientId, clientSecret);
      return res.json({ query, source: requested, total: tracks.length, tracks: tracks.slice(0, limit) });
    }

    // Auto — credential-free providers first, merged and de-duplicated
    const errors = [];
    let merged = [];
    for (const name of ['itunes', 'deezer']) {
      try {
        const found = await searchWithProvider(name, query, limit, clientId, clientSecret);
        merged = dedupeSearchResults([...merged, ...found]);
        if (merged.length >= limit) break;
      } catch (err) {
        errors.push(`${name}: ${err.message}`);
      }
    }

    // Last resort: YouTube (slower, but always works when yt-dlp is installed)
    if (merged.length === 0 && findExecutable('yt-dlp')) {
      try {
        merged = dedupeSearchResults(await searchYouTube(query, limit));
      } catch (err) {
        errors.push(`youtube: ${err.message}`);
      }
    }

    if (merged.length === 0) {
      return res.status(502).json({ error: `No search source returned results. ${errors.join(' | ')}` });
    }

    return res.json({ query, source: 'auto', total: merged.length, tracks: merged.slice(0, limit), warnings: errors });
  } catch (err) {
    console.error('[Solora] Search error:', err);
    return res.status(500).json({ error: err.message || 'Search failed.' });
  }
});

app.listen(PORT, () => {
  console.log(`☀️  Solora running at http://localhost:${PORT}`);
  if (!APP_PASSWORD) console.log('🔓 SOLORA_PASSWORD not set — running in open (local) mode. Set it before exposing Solora publicly.');
  else console.log('🔒 App password protection enabled.');
  console.log(`🔎 Search sources: ${availableSearchSources().map(s => s.id).join(', ')}`);
  for (const [label, bin] of [['yt-dlp', 'yt-dlp'], ['ffmpeg', 'ffmpeg']]) {
    const found = findExecutable(bin);
    if (found) console.log(`✅ ${label}: ${found}`);
    else console.warn(`⚠️  ${label} not found — downloads will fail. Install it (e.g. winget install ${label}) and restart Solora.`);
  }
  if (NAVIDROME_DIR) console.log(`📁 Navidrome default dir: ${NAVIDROME_DIR}`);
  if (BRIDGE_PORT) console.log(`🌉 Bridge separate port configured: ${BRIDGE_PORT} (mount bridge routes under that server)`);
  else if (BRIDGE_ENABLED) console.log(`🌉 Stream bridge enabled on main app (GET /bridge/* — token required)`);
});

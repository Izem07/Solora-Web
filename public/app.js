const inspectBtn         = document.getElementById('inspectBtn');
const urlInput           = document.getElementById('urlInput');
const serverInput        = document.getElementById('serverUrl');
const navidromeDirInput  = document.getElementById('navidromeDirInput');
const navidromeUrlInput  = document.getElementById('navidromeUrlInput');
const navidromeUserInput = document.getElementById('navidromeUserInput');
const navidromePassInput = document.getElementById('navidromePassInput');
const testNavidromeBtn   = document.getElementById('testNavidromeBtn');
const navidromeStatus    = document.getElementById('navidromeStatus');
const trackList          = document.getElementById('trackList');
const collectionHeader   = document.getElementById('collectionHeader');
const selectionToolbar   = document.getElementById('selectionToolbar');
const selectAllCheckbox  = document.getElementById('selectAllCheckbox');
const selectedCountBadge = document.getElementById('selectedCountBadge');
const floatingActionBar  = document.getElementById('floatingActionBar');
const floatingSelectedText = document.getElementById('floatingSelectedText');
const downloadSelectedZipBtn = document.getElementById('downloadSelectedZipBtn');
const sendToNavidromeBtn = document.getElementById('sendToNavidromeBtn');
const toastNotification  = document.getElementById('toastNotification');
const toastMessage      = document.getElementById('toastMessage');
const toastClose        = document.getElementById('toastClose');
const toggleTerminalBtn  = document.getElementById('toggleTerminalBtn');
const terminalBody       = document.getElementById('terminalBody');
const terminalLogs       = document.getElementById('terminalLogs');
const progressSection    = document.getElementById('progressSection');
const progressBarFill    = document.getElementById('progressBarFill');
const progressStatusText = document.getElementById('progressStatusText');
const cancelBtn          = document.getElementById('cancelBtn');
const addTrackRow        = document.getElementById('addTrackRow');
const addTrackInput      = document.getElementById('addTrackInput');
const addTrackBtn        = document.getElementById('addTrackBtn');
const settingsToggle     = document.getElementById('settingsToggle');
const settingsBody       = document.getElementById('settingsBody');
const spotifySearchInput = document.getElementById('spotifySearchInput');
const spotifySearchBtn   = document.getElementById('spotifySearchBtn');
const spotifySearchStatus= document.getElementById('spotifySearchStatus');
const bridgeEnabledToggle= document.getElementById('bridgeEnabledToggle');
const bridgeUrlInput     = document.getElementById('bridgeUrlInput');
const bridgeTokenInput   = document.getElementById('bridgeTokenInput');
const bridgeStatus       = document.getElementById('bridgeStatus');
const searchSourceSelect = document.getElementById('searchSourceSelect');
const toolsStatus        = document.getElementById('toolsStatus');
const resetDefaultsBtn   = document.getElementById('resetDefaultsBtn');
const spotifyClientIdInput = document.getElementById('spotifyClientIdInput');
const spotifyClientSecretInput = document.getElementById('spotifyClientSecretInput');
const spotifyStatus = document.getElementById('spotifyStatus');
const appPasswordInput = document.getElementById('soloraAppPasswordInput');

// ─────────────────────────────────────────────────
// Settings panel toggle
// ─────────────────────────────────────────────────
if (settingsToggle && settingsBody) {
  // Auto-open if no Navidrome URL has been saved yet (first run)
  const hasNavUrl = !!(localStorage.getItem('solora_navidrome_url') || '');
  if (!hasNavUrl) settingsBody.classList.remove('hidden');

  settingsToggle.addEventListener('click', () => {
    const hidden = settingsBody.classList.toggle('hidden');
    settingsToggle.classList.toggle('open', !hidden);
  });
}

let currentTracks     = [];
let currentSourceUrl  = '';
const selectedTrackIds  = new Set();
const downloadedTrackIds = new Set();
let isSingleDownloading = false;

// ─────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────
function escapeHtml(text) {
  if (!text) return '';
  const d = document.createElement('div');
  d.textContent = text;
  return d.innerHTML;
}

// ─────────────────────────────────────────────────
// Icons — authored SVG, one stroke weight
// ─────────────────────────────────────────────────
const ICONS = {
  play:     '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.6 12 8l-6.5 4.4z" fill="currentColor" stroke="none"/></svg>',
  pause:    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.6v8.8M10 3.6v8.8"/></svg>',
  sendNav:  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.6v7.8"/><path d="m5 7.6 3 3 3-3"/><path d="M3 13.2h10"/></svg>',
  check:    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.6 8.4 6.6 11.4 12.4 4.8"/></svg>',
  spinner:  '<svg viewBox="0 0 16 16" aria-hidden="true" class="spin"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="24 10"/></svg>',
};

// ─────────────────────────────────────────────────
// Views — side rail + one workspace
// ─────────────────────────────────────────────────
const VIEWS = ['find', 'library', 'settings'];
let currentView = 'find';

function showView(name) {
  if (name === 'job') name = 'find'; // the job panel now lives inside Find
  if (!VIEWS.includes(name)) name = 'find';
  currentView = name;
  VIEWS.forEach(v => {
    const el = document.getElementById(`view-${v}`);
    if (el) el.classList.toggle('hidden', v !== name);
  });
  document.querySelectorAll('.nav-item').forEach(btn => {
    const on = btn.dataset.view === name;
    if (on) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  if (name === 'settings' || name === 'library') {
    const firstField = document.querySelector(`#view-${name} input`);
    if (firstField && window.innerWidth > 980) firstField.focus({ preventScroll: true });
  }
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => showView(btn.dataset.view));
});

let navidromeConnected = null; // null = unknown, true = ping ok, false = ping failed

function updateRailStatus() {
  const navStat = document.getElementById('railNavidrome');
  const navDot  = document.getElementById('navNavDot');
  const navUrl  = (document.getElementById('navidromeUrlInput')?.value || '').trim();
  const navUser = (document.getElementById('navidromeUserInput')?.value || '').trim();
  if (navStat) {
    const span = navStat.querySelector('span');
    const known = !!(navUrl && navUser);
    if (span) {
      span.textContent = !known ? 'Navidrome not set'
        : navidromeConnected === true ? 'Navidrome connected'
        : navidromeConnected === false ? 'Navidrome unreachable'
        : 'Navidrome configured';
    }
    navStat.classList.toggle('ok', known && navidromeConnected !== false);
    navStat.classList.toggle('bad', !known || navidromeConnected === false);
  }
  if (navDot) {
    navDot.classList.toggle('ok', navidromeConnected === true);
    navDot.classList.toggle('bad', !!navUrl && navidromeConnected === false);
  }
  const bridgeStat = document.getElementById('railBridge');
  if (bridgeStat) {
    const enabled = document.getElementById('bridgeEnabledToggle')?.checked;
    const span = bridgeStat.querySelector('span');
    if (span) span.textContent = enabled ? 'Bridge on' : 'Bridge off';
    bridgeStat.classList.toggle('ok', !!enabled);
  }
}

function setJobBadge(text) {
  const badge = document.getElementById('navJobCount');
  if (!badge) return;
  if (text) { badge.textContent = text; badge.hidden = false; }
  else { badge.hidden = true; }
}

function formatDuration(ms) {
  if (!ms) return '--:--';
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ─────────────────────────────────────────────
// Stream Bridge config + read-only playback
// ─────────────────────────────────────────────
function getBridgeConfig() {
  const enabled = bridgeEnabledToggle ? bridgeEnabledToggle.checked : localStorage.getItem('solora_bridge_enabled') === 'true';
  const url = (bridgeUrlInput ? bridgeUrlInput.value : localStorage.getItem('solora_bridge_url') || '').trim().replace(/\/+$/, '');
  const token = bridgeTokenInput ? bridgeTokenInput.value : localStorage.getItem('solora_bridge_token') || '';
  return { enabled, url, token };
}

let bridgeAudio = new Audio();
let bridgePlayingTrackId = null;

function updateBridgePlayButtons(trackId, isPlaying) {
  document.querySelectorAll(`.btn-play-action[data-id="${trackId}"]`).forEach(btn => {
    if (isPlaying) {
      btn.classList.add('playing');
      btn.innerHTML = ICONS.pause;
      btn.title = 'Pause stream';
    } else {
      btn.classList.remove('playing');
      btn.innerHTML = ICONS.play;
      btn.title = 'Stream via Bridge';
    }
  });
}

function stopBridgePlayback() {
  try { bridgeAudio.pause(); bridgeAudio.src = ''; } catch (_) {}
  if (bridgePlayingTrackId) {
    updateBridgePlayButtons(bridgePlayingTrackId, false);
    bridgePlayingTrackId = null;
  }
}

function toggleBridgePlayback(card, track) {
  const { enabled, url, token } = getBridgeConfig();
  if (!enabled) {
    showToast('⚠️ Enable Stream Bridge in Settings to play via bridge.');
    return;
  }
  if (!url || !token) {
    showToast('⚠️ Set the public bridge URL and token in Settings first.');
    bridgeUrlInput?.focus();
    return;
  }

  const trackId = track.id;
  const btn = card.querySelector('.btn-play-action');

  // Resume/pause the current track
  if (bridgePlayingTrackId === trackId) {
    if (bridgeAudio.paused) {
      bridgeAudio.play().then(() => updateBridgePlayButtons(trackId, true)).catch(() => {});
    } else {
      bridgeAudio.pause();
      updateBridgePlayButtons(trackId, false);
    }
    return;
  }

  // Switch to a new track
  const streamUrl = bridgeAuthUrl(`${url}/bridge/stream/${encodeURIComponent(trackId)}?token=${encodeURIComponent(token)}`);
  logActivity(`[Bridge] Streaming: ${track.title} — ${track.artist || ''}`);
  bridgeAudio.src = streamUrl;
  bridgePlayingTrackId = trackId;
  updateBridgePlayButtons(trackId, true);

  bridgeAudio.play().catch(err => {
    bridgePlayingTrackId = null;
    updateBridgePlayButtons(trackId, false);
    showToast(`❌ Bridge playback failed: ${err.message}`);
    logActivity(`[Bridge Error] ${err.message}`);
  });
}

bridgeAudio.addEventListener('ended', () => stopBridgePlayback());
bridgeAudio.addEventListener('error', () => stopBridgePlayback());

function bridgeAuthUrl(u) {
  const password = sessionStorage.getItem('solora_app_password') || '';
  if (!password) return u;
  try {
    const x = new URL(u);
    x.username = encodeURIComponent('solora');
    x.password = encodeURIComponent(password);
    return x.toString();
  } catch { return u; }
}

function logActivity(msg) {
  if (!terminalLogs) return;
  terminalLogs.textContent += `${msg}\n`;
  terminalLogs.scrollTop = terminalLogs.scrollHeight;
}

function showToast(message, duration = 4500) {
  if (!toastNotification) return;
  if (toastMessage) toastMessage.textContent = message;
  toastNotification.classList.remove('hidden');
  clearTimeout(toastNotification._timer);
  if (duration > 0) {
    toastNotification._timer = setTimeout(() => toastNotification.classList.add('hidden'), duration);
  }
}

function dismissToast() {
  if (!toastNotification) return;
  toastNotification.classList.add('hidden');
  clearTimeout(toastNotification._timer);
}

function notifyFallback(title) {
  showToast(`🔄 Switched to spotdl for "${title}" (yt-dlp failed)`, 0);
  logActivity(`[Fallback] yt-dlp failed → spotdl used for: ${title}`);
}

if (toastClose) {
  toastClose.addEventListener('click', dismissToast);
}

function setProgress(pct, statusText) {
  progressBarFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  if (statusText !== undefined) progressStatusText.textContent = statusText;
}

function showProgress(statusText) {
  progressSection.classList.remove('hidden');
  setProgress(0, statusText);
}

function hideProgress(delay = 2200) {
  setTimeout(() => {
    progressSection.classList.add('hidden');
    setProgress(0);
  }, delay);
}

// ─────────────────────────────────────────────────
// Mark downloaded track card with green border
// ─────────────────────────────────────────────────
function markTrackAsDownloaded(trackId) {
  downloadedTrackIds.add(trackId);
  const card = document.getElementById(`card-${trackId}`);
  if (!card) return;
  card.classList.add('downloaded');
  const btn = card.querySelector('.btn-download-action');
  if (btn) {
    btn.classList.remove('downloading');
    btn.classList.add('downloaded');
    btn.innerHTML = '✓ Downloaded';
    btn.disabled = false; // always keep clickable — they can re-download
  }
}

// ─────────────────────────────────────────────────
// Terminal toggle
// ─────────────────────────────────────────────────
if (toggleTerminalBtn && terminalBody) {
  toggleTerminalBtn.addEventListener('click', () => {
    const hidden = terminalBody.classList.toggle('hidden');
    toggleTerminalBtn.classList.toggle('open', !hidden);
  });
}

// ─────────────────────────────────────────────────
// Server URL & Navidrome dir persistence
// ─────────────────────────────────────────────────
if (serverInput) {
  serverInput.value = localStorage.getItem('solora_server_url') || '';
  serverInput.addEventListener('change', () => {
    const v = serverInput.value.trim().replace(/\/+$/, '');
    v ? localStorage.setItem('solora_server_url', v) : localStorage.removeItem('solora_server_url');
  });
}

if (navidromeDirInput) {
  let savedDir = localStorage.getItem('solora_navidrome_dir') || '';
  if (savedDir.startsWith('\\\\')) {
    savedDir = '/music';
    localStorage.setItem('solora_navidrome_dir', '/music');
  }
  navidromeDirInput.value = savedDir;
  navidromeDirInput.addEventListener('change', () => {
    let v = navidromeDirInput.value.trim();
    if (v.startsWith('\\\\')) {
      v = '/music';
      navidromeDirInput.value = '/music';
    }
    v ? localStorage.setItem('solora_navidrome_dir', v) : localStorage.removeItem('solora_navidrome_dir');
  });
}

if (navidromeUrlInput) {
  navidromeUrlInput.value = localStorage.getItem('solora_navidrome_url') || '';
  navidromeUrlInput.addEventListener('change', () => {
    const v = navidromeUrlInput.value.trim().replace(/\/+$/, '');
    v ? localStorage.setItem('solora_navidrome_url', v) : localStorage.removeItem('solora_navidrome_url');
    updateRailStatus();
  });
}

if (navidromeUserInput) {
  navidromeUserInput.value = localStorage.getItem('solora_navidrome_user') || '';
  navidromeUserInput.addEventListener('change', () => {
    const v = navidromeUserInput.value.trim();
    v ? localStorage.setItem('solora_navidrome_user', v) : localStorage.removeItem('solora_navidrome_user');
    updateRailStatus();
  });
}

if (navidromePassInput) {
  navidromePassInput.value = localStorage.getItem('solora_navidrome_pass') || '';
  navidromePassInput.addEventListener('change', () => {
    const v = navidromePassInput.value;
    v ? localStorage.setItem('solora_navidrome_pass', v) : localStorage.removeItem('solora_navidrome_pass');
  });
}

if (bridgeEnabledToggle) {
  bridgeEnabledToggle.checked = localStorage.getItem('solora_bridge_enabled') === 'true';
  bridgeEnabledToggle.addEventListener('change', () => {
    localStorage.setItem('solora_bridge_enabled', bridgeEnabledToggle.checked ? 'true' : 'false');
    updateRailStatus();
  });
}

if (bridgeUrlInput) {
  bridgeUrlInput.value = localStorage.getItem('solora_bridge_url') || '';
  bridgeUrlInput.addEventListener('change', () => {
    const v = bridgeUrlInput.value.trim().replace(/\/+$/, '');
    v ? localStorage.setItem('solora_bridge_url', v) : localStorage.removeItem('solora_bridge_url');
  });
}

if (bridgeTokenInput) {
  bridgeTokenInput.value = localStorage.getItem('solora_bridge_token') || '';
  bridgeTokenInput.addEventListener('change', () => {
    const v = bridgeTokenInput.value;
    v ? localStorage.setItem('solora_bridge_token', v) : localStorage.removeItem('solora_bridge_token');
  });
}

if (spotifyClientIdInput) {
  spotifyClientIdInput.value = localStorage.getItem('solora_spotify_client_id') || '';
  spotifyClientIdInput.addEventListener('change', () => {
    const v = spotifyClientIdInput.value.trim();
    v ? localStorage.setItem('solora_spotify_client_id', v) : localStorage.removeItem('solora_spotify_client_id');
  });
}

if (spotifyClientSecretInput) {
  spotifyClientSecretInput.value = localStorage.getItem('solora_spotify_client_secret') || '';
  spotifyClientSecretInput.addEventListener('change', () => {
    const v = spotifyClientSecretInput.value;
    v ? localStorage.setItem('solora_spotify_client_secret', v) : localStorage.removeItem('solora_spotify_client_secret');
  });
}

if (appPasswordInput) {
  appPasswordInput.value = sessionStorage.getItem('solora_app_password') || '';
  appPasswordInput.addEventListener('change', () => {
    const v = appPasswordInput.value;
    v ? sessionStorage.setItem('solora_app_password', v) : sessionStorage.removeItem('solora_app_password');
  });
}

// ─────────────────────────────────────────────────
// Navidrome Test & Status Feedback
// ─────────────────────────────────────────────────
function setNavidromeStatus(type, message) {
  if (!navidromeStatus) return;
  navidromeStatus.className = `navidrome-status ${type}`;
  navidromeStatus.textContent = message;
  navidromeStatus.classList.remove('hidden');
}

async function testNavidromeConnection(silent = false) {
  const user = navidromeUserInput?.value.trim() || '';
  const pass = navidromePassInput?.value || '';
  const navidromeUrl = (navidromeUrlInput?.value.trim() || localStorage.getItem('solora_navidrome_url') || '').replace(/\/+$/, '');

  if (!user) {
    if (!silent) setNavidromeStatus('error', '⚠️ Enter a Navidrome username to test');
    return false;
  }

  const base = getBaseUrl() || '';
  if (testNavidromeBtn) {
    testNavidromeBtn.disabled = true;
    testNavidromeBtn.textContent = '...';
  }
  setNavidromeStatus('checking', 'Checking Navidrome credentials...');

  try {
    const res = await apiFetch(`${base}/api/navidrome-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ user, pass, navidromeUrl })
    });
    const data = await res.json();

    if (res.ok && data.success) {
      navidromeConnected = true;
      updateRailStatus();
      setNavidromeStatus('success', `✓ ${data.message}`);
      return true;
    } else {
      navidromeConnected = false;
      updateRailStatus();
      setNavidromeStatus('error', `❌ ${data.message || 'Authentication failed'}`);
      return false;
    }
  } catch (err) {
    navidromeConnected = false;
    updateRailStatus();
    setNavidromeStatus('error', `❌ Cannot reach server: ${err.message}`);
    return false;
  } finally {
    if (testNavidromeBtn) {
      testNavidromeBtn.disabled = false;
      testNavidromeBtn.textContent = 'Test';
    }
  }
}

if (testNavidromeBtn) {
  testNavidromeBtn.addEventListener('click', () => testNavidromeConnection(false));
}

// Check on initial load if credentials already saved
if (navidromeUserInput?.value.trim()) {
  testNavidromeConnection(true);
}

function getBaseUrl() {
  const custom = (serverInput?.value || '').trim() || localStorage.getItem('solora_server_url') || '';
  if (custom) return custom.replace(/\/+$/, '');

  // If hosted on GitHub Pages or remote host and no backend configured, warn user
  if (window.location.hostname.endsWith('github.io')) {
    return null;
  }
  return '';
}

// ─────────────────────────────────────────────
// Auth helper — sends Spotify client creds from Settings (server-side fallback via .env)
// ─────────────────────────────────────────────
function authHeaders() {
  const headers = {};
  const clientId = localStorage.getItem('solora_spotify_client_id') || '';
  const clientSecret = localStorage.getItem('solora_spotify_client_secret') || '';
  if (clientId) headers['X-Spotify-Client-Id'] = clientId;
  if (clientSecret) headers['X-Spotify-Client-Secret'] = clientSecret;
  return headers;
}

let _authToastCooldown = false;
function apiFetch(input, init = {}) {
  const headers = new Headers(init.headers || {});
  const password = sessionStorage.getItem('solora_app_password') || '';
  if (password && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${password}`);
  return fetch(input, { ...init, headers }).then(res => {
    if (res.status === 401 && !_authToastCooldown) {
      _authToastCooldown = true;
      showToast('🔒 Authentication required — enter your Solora app password in Settings.', 8000);
      setTimeout(() => { _authToastCooldown = false; }, 10000);
    }
    return res;
  });
}

// ─────────────────────────────────────────────────
// SSE stream reader helper
// callback(msg) is called for each parsed JSON event
// returns a cancel function
// ─────────────────────────────────────────────────
function readSSEStream(fetchPromise, onMessage, onError) {
  let cancelled = false;
  let reader = null;

  fetchPromise.then(response => {
    if (cancelled) return;
    if (!response.ok) {
      return response.text().then(t => onError(new Error(`Server ${response.status}: ${t}`))).catch(onError);
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const pump = ({ done, value }) => {
      if (cancelled) return;
      if (value) {
        buffer += decoder.decode(value, { stream: !done });

        const parts = buffer.split('\n\n');
        buffer = parts.pop();

        for (const part of parts) {
          const line = part.replace(/^data: /, '').trim();
          if (!line || line.startsWith(':')) continue; // skip keepalives
          try {
            onMessage(JSON.parse(line));
          } catch (_) {}
        }
      }
      if (done) return;
      reader.read().then(pump).catch(err => { if (!cancelled) onError(err); });
    };

    reader.read().then(pump).catch(err => { if (!cancelled) onError(err); });
  }).catch(err => { if (!cancelled) onError(err); });

  return () => {
    cancelled = true;
    try { reader?.cancel(); } catch (_) {}
  };
}

// ─────────────────────────────────────────────────
// Inspect button
// ─────────────────────────────────────────────────
inspectBtn.addEventListener('click', async () => {
  const url = urlInput.value.trim();
  if (!url) return;

  const base = getBaseUrl();
  if (base === null) {
    trackList.innerHTML = `<div class="placeholder" style="color:#ef4444">⚠️ You are on GitHub Pages! Please enter your running Solora backend address (e.g. <code>http://localhost:3000</code> or your server IP) in the "Solora Backend Server" field above.</div>`;
    inspectBtn.disabled = false;
    inspectBtn.textContent = 'Inspect';
    serverInput?.focus();
    return;
  }

  inspectBtn.disabled = true;
  inspectBtn.textContent = 'Inspecting...';
  collectionHeader.classList.add('hidden');
  selectionToolbar.classList.add('hidden');
  floatingActionBar.classList.add('hidden');
  if (addTrackRow) addTrackRow.classList.add('hidden');
  selectedTrackIds.clear();
  selectAllCheckbox.checked = false;

  logActivity(`[Inspect] Querying metadata for: ${url}`);
  trackList.innerHTML = `
    <div class="placeholder">
      <div class="spinner"></div>
      <div>Fetching track metadata from Spotify...</div>
    </div>
  `;

  try {
    const res  = await apiFetch(`${base}/api/metadata?url=${encodeURIComponent(url)}`, { headers: authHeaders() });
    const data = await res.json();

    if (!res.ok || data.error) {
      trackList.innerHTML = `<div class="placeholder" style="color:#ef4444">❌ ${data.error || 'Failed to inspect link.'}</div>`;
      return;
    }

    currentTracks    = data.tracks || [];
    currentSourceUrl = url;
    renderMetadata(data, base);
    // Reveal the "add individual track" row now that we have a list
    if (addTrackRow) addTrackRow.classList.remove('hidden');
    if (addTrackInput) addTrackInput.value = '';
  } catch (err) {
    trackList.innerHTML = `<div class="placeholder" style="color:#ef4444">❌ Connection error: ${err.message}</div>`;
  } finally {
    inspectBtn.disabled  = false;
    inspectBtn.textContent = 'Inspect';
  }
});

// ─────────────────────────────────────────────────
// Add individual track
// ─────────────────────────────────────────────────
async function addIndividualTrack() {
  const url = addTrackInput?.value.trim();
  if (!url) return;

  // Must be a /track/ URL
  if (!url.includes('spotify.com/track/')) {
    showToast('⚠️ Paste a Spotify track URL (not a playlist or album).');
    addTrackInput?.select();
    return;
  }

  // Duplicate check
  const urlId = url.match(/track\/([a-zA-Z0-9]+)/)?.[1];
  if (urlId && currentTracks.some(t => t.id === urlId)) {
    showToast('⚠️ That track is already in the list.');
    addTrackInput.value = '';
    return;
  }

  const base = getBaseUrl();
  addTrackBtn.disabled = true;
  addTrackBtn.textContent = '...';
  logActivity(`[Add Track] Fetching: ${url}`);

  // Show a skeleton card while fetching
  const skeletonId = `skeleton-${Date.now()}`;
  const skeleton = document.createElement('div');
  skeleton.className = 'track-card track-skeleton';
  skeleton.id = skeletonId;
  skeleton.innerHTML = `
    <div class="track-checkbox-wrap"><input type="checkbox" class="custom-checkbox" disabled></div>
    <div class="track-main">
      <div class="track-thumb-placeholder skeleton-pulse"></div>
      <div class="track-details">
        <div class="skeleton-line skeleton-pulse" style="width:60%;height:13px;margin-bottom:6px;border-radius:4px"></div>
        <div class="skeleton-line skeleton-pulse" style="width:40%;height:11px;border-radius:4px"></div>
      </div>
    </div>
    <div class="track-actions"><div class="track-right"><span style="color:#444;font-size:0.8rem">Loading...</span></div></div>
  `;

  // Remove placeholder text if this is the first track
  const placeholder = trackList.querySelector('.placeholder');
  if (placeholder) placeholder.remove();

  trackList.appendChild(skeleton);
  trackList.scrollTop = trackList.scrollHeight;

  try {
    const res  = await apiFetch(`${base}/api/metadata?url=${encodeURIComponent(url)}`, { headers: authHeaders() });
    const data = await res.json();

    if (!res.ok || data.error) throw new Error(data.error || 'Failed to fetch track');
    if (!data.tracks?.length) throw new Error('No track data returned');

    const track = data.tracks[0];

    // Replace skeleton with real card
    skeleton.remove();
    currentTracks.push(track);
    appendTrackCard(track, base);

    // Make sure toolbar is visible
    selectionToolbar.classList.remove('hidden');
    updateSelectionUI();

    addTrackInput.value = '';
    logActivity(`[Add Track] ✓ Added: ${track.title} — ${track.artist}`);
    showToast(`✓ Added: ${track.title}`);
  } catch (err) {
    skeleton.remove();
    showToast(`❌ ${err.message}`);
    logActivity(`[Add Track Error] ${err.message}`);
  } finally {
    addTrackBtn.disabled  = false;
    addTrackBtn.textContent = '+ Add';
  }
}

// Wire up button + Enter key
if (addTrackBtn)  addTrackBtn.addEventListener('click', addIndividualTrack);
if (addTrackInput) addTrackInput.addEventListener('keydown', e => { if (e.key === 'Enter') addIndividualTrack(); });

// ─────────────────────────────────────────────────
// Spotify track search (debounced 300ms)
// ─────────────────────────────────────────────────
let spotifySearchDebounce = null;

async function runSpotifySearch() {
  const q = (spotifySearchInput?.value || '').trim();
  if (!q) {
    trackList.innerHTML = `<div class="placeholder">Search for a song, artist, or album…</div>`;
    collectionHeader.classList.add('hidden');
    selectionToolbar.classList.add('hidden');
    spotifySearchStatus?.classList.add('hidden');
    return;
  }

  const base = getBaseUrl();
  if (base === null) {
    trackList.innerHTML = `<div class="placeholder" style="color:#ef4444">⚠️ You are on GitHub Pages! Please enter your running Solora backend address in Settings.</div>`;
    return;
  }

  spotifySearchBtn.disabled = true;
  try {
    const source = searchSourceSelect?.value || localStorage.getItem('solora_search_source') || 'auto';
    logActivity(`[Search:${source}] ${q}`);
    const res = await apiFetch(`${base}/api/search?q=${encodeURIComponent(q)}&limit=20&source=${encodeURIComponent(source)}`, { headers: authHeaders() });
    const data = await res.json();

    if (!res.ok || data.error) throw new Error(data.error || `Server ${res.status}`);
    if (spotifySearchStatus) {
      const used = (data.tracks || []).reduce((acc, t) => {
        const s = t.source || data.source || 'search';
        acc[s] = (acc[s] || 0) + 1;
        return acc;
      }, {});
      spotifySearchStatus.textContent = `${(data.tracks || []).length} result(s) — ` +
        Object.entries(used).map(([s, n]) => `${n} ${s}`).join(', ');
    }
    renderSearchResults(data, base);
  } catch (err) {
    trackList.innerHTML = `<div class="placeholder" style="color:#ef4444">❌ ${err.message}</div>`;
    collectionHeader.classList.add('hidden');
    selectionToolbar.classList.add('hidden');
    spotifySearchStatus?.classList.add('hidden');
  } finally {
    spotifySearchBtn.disabled = false;
  }
}

if (spotifySearchInput) {
  spotifySearchInput.addEventListener('input', () => {
    clearTimeout(spotifySearchDebounce);
    spotifySearchDebounce = setTimeout(runSpotifySearch, 300);
  });
  spotifySearchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      clearTimeout(spotifySearchDebounce);
      runSpotifySearch();
    }
  });
}
if (spotifySearchBtn) spotifySearchBtn.addEventListener('click', runSpotifySearch);

// ─────────────────────────────────────────────────
// Render Spotify search results as track cards
// Quick actions: + Add, Download MP3, 🚀 Sync to Navidrome, ▶ Bridge play
// ─────────────────────────────────────────────────
function renderSearchResults(data, base) {
  const isJunkText = s => !s || /^[\s._\-–—•·*#~]+$/.test(s.trim());
  const bridgeCfg = getBridgeConfig();

  collectionHeader.classList.add('hidden');
  selectionToolbar.classList.add('hidden');

  const tracks = data.tracks || [];
  currentTracks = tracks;
  selectedTrackIds.clear();
  if (!tracks.length) {
    trackList.innerHTML = `<div class="placeholder">No tracks matched "${escapeHtml(data.query || '')}".</div>`;
    return;
  }

  trackList.innerHTML = '';

  tracks.forEach(track => {
    const isAdded = currentTracks.some(t => t.id === track.id);
    const cleanAlbum = isJunkText(track.album) ? '' : track.album.trim();
    const cleanArtist = isJunkText(track.artist) ? '' : track.artist.trim();

    const metaParts = [];
    if (cleanAlbum) metaParts.push(cleanAlbum);
    if (track.year) metaParts.push(track.year);
    if (track.sources && track.sources.length > 1) metaParts.push(`${track.sources.length} sources agree`);
    const metaLine = metaParts.join(' · ');

    const card = document.createElement('div');
    card.className = 'track-card';
    card.id = `card-${track.id}`;

    card.innerHTML = `
      <div class="track-checkbox-wrap">
        <input type="checkbox" class="custom-checkbox track-select-box" data-id="${escapeHtml(track.id)}">
      </div>
      <div class="track-main">
        ${track.coverArt ? `<img src="${escapeHtml(track.coverArt)}" class="track-thumb" alt="Art">` : '<div class="track-thumb-placeholder"></div>'}
        <div class="track-details">
          <div class="track-title" title="${escapeHtml(track.title)}">${escapeHtml(track.title)}</div>
          ${cleanArtist ? `<div class="track-artist" title="${escapeHtml(cleanArtist)}">${escapeHtml(cleanArtist)}</div>` : ''}
          ${metaLine ? `<div class="track-meta">${escapeHtml(metaLine)}</div>` : ''}
        </div>
      </div>
      <div class="track-actions">
        <div class="track-right">
          <span class="track-duration">${formatDuration(track.durationMs)}</span>
          <button class="btn-play-action" data-id="${escapeHtml(track.id)}" title="Play a preview" aria-label="Play a preview">${ICONS.play}</button>
        </div>
      </div>
    `;

    const box = card.querySelector('.track-select-box');
    box.addEventListener('change', e => toggleTrackSelection(track.id, e.target.checked));

    card.querySelector('.btn-play-action').addEventListener('click', e => {
      e.stopPropagation();
      playPreview(track);
    });

    card.addEventListener('click', e => {
      if (e.target.closest('button, input, a')) return;
      toggleTrackSelection(track.id, !selectedTrackIds.has(track.id));
      box.checked = selectedTrackIds.has(track.id);
    });

    trackList.appendChild(card);
  });
}

// ─────────────────────────────────────────────────
// Append a single track card to the live list
// ─────────────────────────────────────────────────
function appendTrackCard(track, base) {
  const isDownloaded = downloadedTrackIds.has(track.id);
  const navidromeSentIds = JSON.parse(localStorage.getItem('solora_navidrome_sent') || '[]');
  const isSentToNav = navidromeSentIds.includes(track.id);

  const card = document.createElement('div');
  card.className = `track-card${isDownloaded ? ' downloaded' : ''}${isSentToNav ? ' nav-sent' : ''}`;
  card.id = `card-${track.id}`;

  const isJunkText = s => !s || /^[\s._\-–—•·*#~]+$/.test(s.trim());
  const cleanAlbum = isJunkText(track.album) ? '' : track.album.trim();
  const cleanArtist = isJunkText(track.artist) ? '' : track.artist.trim();

  const metaParts = [];
  if (cleanAlbum) metaParts.push(cleanAlbum);
  if (track.year) metaParts.push(track.year);
  if (track.sources && track.sources.length > 1) metaParts.push(`${track.sources.length} sources agree`);
  const metaLine = metaParts.join(' · ');

  card.innerHTML = `
    <div class="track-checkbox-wrap">
      <input type="checkbox" class="custom-checkbox track-select-box" data-id="${escapeHtml(track.id)}">
    </div>
    <div class="track-main">
      ${track.coverArt ? `<img src="${escapeHtml(track.coverArt)}" class="track-thumb" alt="Art">` : '<div class="track-thumb-placeholder"></div>'}
      <div class="track-details">
        <div class="track-title" title="${escapeHtml(track.title)}">${escapeHtml(track.title)}</div>
        ${cleanArtist ? `<div class="track-artist" title="${escapeHtml(cleanArtist)}">${escapeHtml(cleanArtist)}</div>` : ''}
        ${metaLine ? `<div class="track-meta">${escapeHtml(metaLine)}</div>` : ''}
      </div>
    </div>
    <div class="track-actions">
      <div class="track-right">
        <div class="track-progress-wrap hidden">
          <div class="track-progress-bar"><div class="track-progress-fill" id="tp-${track.id}"></div></div>
        </div>
        <span class="track-duration">${formatDuration(track.durationMs)}</span>
        <button class="btn-play-action" data-id="${escapeHtml(track.id)}" title="Play a preview" aria-label="Play a preview">${ICONS.play}</button>
      </div>
    </div>
  `;

  card.querySelector('.track-select-box').addEventListener('change', e => {
    toggleTrackSelection(track.id, e.target.checked);
  });

  card.querySelector('.btn-play-action')?.addEventListener('click', e => {
    e.stopPropagation();
    playPreview(track);
  });
  card.addEventListener('click', e => {
    if (e.target.closest('button, input, a')) return;
    toggleTrackSelection(track.id, !selectedTrackIds.has(track.id));
    const box = card.querySelector('.track-select-box');
    if (box) box.checked = selectedTrackIds.has(track.id);
  });

  // Flash the new card so the user sees it was added
  card.classList.add('track-added');
  setTimeout(() => card.classList.remove('track-added'), 800);

  trackList.appendChild(card);
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ─────────────────────────────────────────────────
// Render track list
// ─────────────────────────────────────────────────
function renderMetadata(data, base) {
  if (data.type === 'playlist' || data.type === 'album') {
    collectionHeader.classList.remove('hidden');
    collectionHeader.innerHTML = `
      ${data.coverArt ? `<img src="${escapeHtml(data.coverArt)}" class="collection-cover" alt="Cover">` : ''}
      <div class="collection-meta">
        <h2>${escapeHtml(data.title)}</h2>
        <p>${escapeHtml(data.subtitle || '')} &bull; ${data.totalTracks} track${data.totalTracks === 1 ? '' : 's'}</p>
      </div>
    `;
  } else {
    collectionHeader.classList.add('hidden');
  }

  if (!data.tracks?.length) {
    trackList.innerHTML = `<div class="placeholder">No tracks found.</div>`;
    selectionToolbar.classList.add('hidden');
    return;
  }

  selectionToolbar.classList.remove('hidden');
  trackList.innerHTML = '';

  data.tracks.forEach(track => {
    const isDownloaded = downloadedTrackIds.has(track.id);
    const navidromeSentIds = JSON.parse(localStorage.getItem('solora_navidrome_sent') || '[]');
    const isSentToNav = navidromeSentIds.includes(track.id);

    const card = document.createElement('div');
    card.className = `track-card${isDownloaded ? ' downloaded' : ''}${isSentToNav ? ' nav-sent' : ''}`;
    card.id = `card-${track.id}`;

    const isJunkText = s => !s || /^[\s._\-–—•·*#~]+$/.test(s.trim());
    const cleanAlbum = isJunkText(track.album) ? '' : track.album.trim();
    const cleanArtist = isJunkText(track.artist) ? '' : track.artist.trim();

    const metaParts = [];
    if (cleanAlbum) metaParts.push(cleanAlbum);
    if (track.year) metaParts.push(track.year);
    if (track.sources && track.sources.length > 1) metaParts.push(`${track.sources.length} sources agree`);
    const metaLine = metaParts.join(' · ');

    card.innerHTML = `
      <div class="track-checkbox-wrap">
        <input type="checkbox" class="custom-checkbox track-select-box" data-id="${escapeHtml(track.id)}">
      </div>
      <div class="track-main">
        ${track.coverArt ? `<img src="${escapeHtml(track.coverArt)}" class="track-thumb" alt="Art">` : '<div class="track-thumb-placeholder"></div>'}
        <div class="track-details">
          <div class="track-title" title="${escapeHtml(track.title)}">${escapeHtml(track.title)}</div>
          ${cleanArtist ? `<div class="track-artist" title="${escapeHtml(cleanArtist)}">${escapeHtml(cleanArtist)}</div>` : ''}
          ${metaLine ? `<div class="track-meta">${escapeHtml(metaLine)}</div>` : ''}
        </div>
      </div>
      <div class="track-actions">
        <div class="track-right">
          <div class="track-progress-wrap hidden">
            <div class="track-progress-bar"><div class="track-progress-fill" id="tp-${track.id}"></div></div>
          </div>
          <span class="track-duration">${formatDuration(track.durationMs)}</span>
          <button class="btn-play-action" data-id="${escapeHtml(track.id)}" title="Play a preview" aria-label="Play a preview">${ICONS.play}</button>
        </div>
      </div>
    `;

    card.querySelector('.track-select-box').addEventListener('change', e => {
      toggleTrackSelection(track.id, e.target.checked);
    });

    card.querySelector('.btn-play-action')?.addEventListener('click', e => {
      e.stopPropagation();
      playPreview(track);
    });

    trackList.appendChild(card);
  });

  updateSelectionUI();
}

// ─────────────────────────────────────────────────
// Selection management
// ─────────────────────────────────────────────────
function toggleTrackSelection(trackId, isSelected) {
  const card = document.getElementById(`card-${trackId}`);
  if (isSelected) {
    selectedTrackIds.add(trackId);
    card?.classList.add('selected');
  } else {
    selectedTrackIds.delete(trackId);
    card?.classList.remove('selected');
  }
  updateSelectionUI();
}

selectAllCheckbox.addEventListener('change', () => {
  const checkAll = selectAllCheckbox.checked;
  currentTracks.forEach(track => {
    const card = document.getElementById(`card-${track.id}`);
    const box  = card?.querySelector('.track-select-box');
    if (box) box.checked = checkAll;
    if (checkAll) { selectedTrackIds.add(track.id); card?.classList.add('selected'); }
    else          { selectedTrackIds.delete(track.id); card?.classList.remove('selected'); }
  });
  updateSelectionUI();
});

function updateSelectionUI() {
  const count = selectedTrackIds.size;
  selectedCountBadge.textContent  = `${count} selected`;
  floatingSelectedText.textContent = `${count} track${count === 1 ? '' : 's'} selected`;
  count > 0
    ? floatingActionBar.classList.remove('hidden')
    : floatingActionBar.classList.add('hidden');
  selectAllCheckbox.checked = currentTracks.length > 0 && count === currentTracks.length;
}

function getSelectedTracks() {
  return currentTracks.filter(t => selectedTrackIds.has(t.id));
}

// ─────────────────────────────────────────────────
// Per-track mini progress bar helpers
// ─────────────────────────────────────────────────
function showTrackProgress(trackId) {
  const card = document.getElementById(`card-${trackId}`);
  if (!card) return;
  card.querySelector('.track-progress-wrap')?.classList.remove('hidden');
}

function setTrackProgress(trackId, pct) {
  const fill = document.getElementById(`tp-${trackId}`);
  if (fill) fill.style.width = `${pct}%`;
}

function hideTrackProgress(trackId) {
  const card = document.getElementById(`card-${trackId}`);
  if (!card) return;
  card.querySelector('.track-progress-wrap')?.classList.add('hidden');
  setTrackProgress(trackId, 0);
}

// ─────────────────────────────────────────────────
// 1. Batch ZIP download — SSE
// ─────────────────────────────────────────────────
downloadSelectedZipBtn.addEventListener('click', () => {
  const selected = getSelectedTracks();
  if (!selected.length) return;

  const base = getBaseUrl();
  downloadSelectedZipBtn.disabled = true;
  downloadSelectedZipBtn.textContent = 'Preparing...';
  showView('job');

  showProgress(`Starting download for ${selected.length} track(s)...`);
  logActivity(`[Zip] Starting SSE job for ${selected.length} tracks...`);

  let cancelStream = null;
  let done = false;

  const cleanup = () => {
    downloadSelectedZipBtn.disabled = false;
    downloadSelectedZipBtn.textContent = 'Download selected (.zip)';
  };

  cancelBtn.onclick = () => {
    if (cancelStream) cancelStream();
    done = true;
    cleanup();
    hideProgress(0);
    showToast('⚠️ Zip download cancelled.');
    logActivity('[Zip] Cancelled.');
    // Clean up per-track progress bars
    selected.forEach(t => hideTrackProgress(t.id));
  };

  cancelStream = readSSEStream(
    apiFetch(`${base}/api/zip-start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ tracks: selected })
    }),
    (msg) => {
      if (done) return;
      if (msg.type === 'log') {
        logActivity(`[Solora] ${msg.data}`);
      } else if (msg.type === 'fallback') {
        notifyFallback(msg.data.title);
      } else if (msg.type === 'status') {
        logActivity(`[Zip] ${msg.data}`);
        progressStatusText.textContent = msg.data;
      } else if (msg.type === 'track_start') {
        const pct = Math.round((msg.data.completed / msg.data.total) * 90);
        setProgress(Math.max(pct, 3), `Downloading (${msg.data.completed + 1}/${msg.data.total}): ${msg.data.title}`);
        showTrackProgress(msg.data.id);
        setTrackProgress(msg.data.id, 0);
      } else if (msg.type === 'track_progress') {
        setTrackProgress(msg.data.id, msg.data.pct);
      } else if (msg.type === 'track_done') {
        const pct = Math.round((msg.data.completed / msg.data.total) * 90);
        setProgress(pct, `Completed ${msg.data.completed} of ${msg.data.total}...`);
        hideTrackProgress(msg.data.id);
        if (msg.data.id) markTrackAsDownloaded(msg.data.id);
        if (msg.data.match && msg.data.match.ok === false) {
          showToast(`⚠ "${msg.data.title}" may be a different version — length differs by ${Math.round(msg.data.match.deltaMs / 1000)}s`, 7000);
        }
      } else if (msg.type === 'track_fail') {
        const pct = Math.round((msg.data.completed / msg.data.total) * 90);
        setProgress(pct, `${msg.data.completed}/${msg.data.total} — ⚠ Failed: ${msg.data.title}`);
        hideTrackProgress(msg.data.id);
      } else if (msg.type === 'error') {
        showToast(`❌ ${msg.data}`);
        logActivity(`[Zip Error] ${msg.data}`);
        setProgress(0, `❌ ${msg.data}`);
        hideProgress(3000);
        cleanup();
        done = true;
      } else if (msg.type === 'done') {
        setProgress(95, `Bundling ${msg.data.count} track(s) into ZIP...`);
        logActivity(`[Zip] Packaging ${msg.data.count} tracks...`);

        const a = document.createElement('a');
        a.href = `${base}/api/zip-download/${msg.data.token}`;
        a.download = 'Solora_Music_Bundle.zip';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        setProgress(100, 'ZIP complete!');
        showToast(`ZIP downloaded — ${msg.data.count} tracks`);
        logActivity('[Zip] Complete.');
        hideProgress(2500);
        cleanup();
        done = true;
      }
    },
    (err) => {
      if (done) return;
      showToast(`❌ Zip error: ${err.message}`);
      logActivity(`[Zip Error] ${err.message}`);
      setProgress(0, `❌ ${err.message}`);
      hideProgress(3000);
      cleanup();
    }
  );
});

// ─────────────────────────────────────────────────
// 2. Send to Navidrome — SSE
// ─────────────────────────────────────────────────
sendToNavidromeBtn.addEventListener('click', () => {
  const selected = getSelectedTracks();
  if (!selected.length) return;

  const base       = getBaseUrl();
  let targetDir = navidromeDirInput?.value.trim() || '';
  if (targetDir.startsWith('\\\\')) {
    targetDir = '/music';
    if (navidromeDirInput) navidromeDirInput.value = '/music';
    localStorage.setItem('solora_navidrome_dir', '/music');
  }

  sendToNavidromeBtn.disabled  = true;
  sendToNavidromeBtn.textContent = 'Syncing...';
  showView('job');

  showProgress(`Sending ${selected.length} track(s) to Navidrome...`);
  logActivity(`[Navidrome] Syncing ${selected.length} tracks → ${targetDir || '(server default)'}`);

  let cancelStream = null;
  let done = false;

  const cleanup = () => {
    sendToNavidromeBtn.disabled  = false;
    sendToNavidromeBtn.textContent = 'Send to Navidrome';
  };

  cancelBtn.onclick = () => {
    if (cancelStream) cancelStream();
    done = true;
    cleanup();
    hideProgress(0);
    showToast('⚠️ Navidrome sync cancelled.');
    logActivity('[Navidrome] Cancelled.');
    selected.forEach(t => hideTrackProgress(t.id));
  };

  const navUser    = navidromeUserInput?.value.trim() || '';
  const navPass    = navidromePassInput?.value || '';
  const navUrl     = (navidromeUrlInput?.value.trim() || localStorage.getItem('solora_navidrome_url') || '').replace(/\/+$/, '');

  cancelStream = readSSEStream(
    apiFetch(`${base}/api/send-to-navidrome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        tracks: selected,
        destinationDir: targetDir,
        navidromeUser: navUser,
        navidromePass: navPass,
        navidromeUrl: navUrl
      })
    }),
    (msg) => {
      if (done) return;
      if (msg.type === 'log') {
        logActivity(`[Navidrome] ${msg.data}`);
      } else if (msg.type === 'fallback') {
        notifyFallback(msg.data.title);
      } else if (msg.type === 'status') {
        logActivity(`[Navidrome] ${msg.data}`);
        progressStatusText.textContent = msg.data;
      } else if (msg.type === 'track_start') {
        const pct = Math.round((msg.data.completed / msg.data.total) * 90);
        setProgress(Math.max(pct, 3), `Sending (${msg.data.completed + 1}/${msg.data.total}): ${msg.data.title}`);
        showTrackProgress(msg.data.id);
        setTrackProgress(msg.data.id, 0);
      } else if (msg.type === 'track_progress') {
        setTrackProgress(msg.data.id, msg.data.pct);
      } else if (msg.type === 'track_done') {
        const pct = Math.round((msg.data.completed / msg.data.total) * 90);
        setProgress(pct, `Synced ${msg.data.completed} of ${msg.data.total}...`);
        hideTrackProgress(msg.data.id);
        if (msg.data.id) markTrackSentToNav(msg.data.id);
      } else if (msg.type === 'track_fail') {
        const pct = Math.round((msg.data.completed / msg.data.total) * 90);
        setProgress(pct, `${msg.data.completed}/${msg.data.total} — ⚠ Failed: ${msg.data.title}`);
        hideTrackProgress(msg.data.id);
      } else if (msg.type === 'done') {
        setProgress(100, `Synced ${msg.data.succeeded}/${msg.data.total} tracks!`);
        let toast = `Synced ${msg.data.succeeded} track${msg.data.succeeded === 1 ? '' : 's'} to Navidrome`;
        if (msg.data.scanTriggered) toast += ' (Library scan started)';
        showToast(toast);
        logActivity(`[Navidrome] Done: ${msg.data.succeeded} succeeded, ${msg.data.failed} failed → ${msg.data.targetDir}`);
        hideProgress(2000);
        cleanup();
        done = true;
      }
    },
    (err) => {
      if (done) return;
      showToast(`❌ Navidrome error: ${err.message}`);
      logActivity(`[Navidrome Error] ${err.message}`);
      setProgress(0, `❌ ${err.message}`);
      hideProgress(3000);
      cleanup();
    }
  );
});

// ─────────────────────────────────────────────────
// Mark a track as sent to Navidrome (rocket → blue ✓, stays clickable)
// ─────────────────────────────────────────────────
function markTrackSentToNav(trackId) {
  const card = document.getElementById(`card-${trackId}`);
  if (!card) return;
  card.classList.add('nav-sent');
  const btn = card.querySelector('.btn-send-nav');
  if (btn) {
    btn.classList.add('sent');
    btn.textContent = '✓';
    btn.disabled = false; // keep clickable — confirm dialog handles repeat sends
    btn.title = 'Sent to Navidrome — click to send again';
  }
  // Persist across re-renders
  const stored = JSON.parse(localStorage.getItem('solora_navidrome_sent') || '[]');
  if (!stored.includes(trackId)) {
    stored.push(trackId);
    localStorage.setItem('solora_navidrome_sent', JSON.stringify(stored));
  }
}

// ─────────────────────────────────────────────────
// Single-track Send to Navidrome (SSE)
// ─────────────────────────────────────────────────
function triggerSingleNavidrome(track, card, base) {
  const navBtn = card.querySelector('.btn-send-nav');
  if (navBtn?.disabled) return;

  let targetDir = navidromeDirInput?.value.trim() || '';
  if (targetDir.startsWith('\\\\')) {
    targetDir = '/music';
    if (navidromeDirInput) navidromeDirInput.value = '/music';
    localStorage.setItem('solora_navidrome_dir', '/music');
  }
  if (!targetDir) {
    showToast('⚠️ Set your Navidrome Music Directory in the settings first.');
    navidromeDirInput?.focus();
    return;
  }

  if (navBtn) { navBtn.disabled = true; navBtn.textContent = '⏳'; navBtn.title = 'Sending...'; }
  showTrackProgress(track.id);
  setTrackProgress(track.id, 0);
  showView('job');
  showProgress(`Sending to Navidrome: ${track.title}...`);
  logActivity(`[Navidrome] Sending: ${track.title} - ${track.artist || ''}`);

  let done = false;

  const navUser = navidromeUserInput?.value.trim() || '';
  const navPass = navidromePassInput?.value || '';
  const navUrl  = (navidromeUrlInput?.value.trim() || localStorage.getItem('solora_navidrome_url') || '').replace(/\/+$/, '');

  const cancelStream = readSSEStream(
    apiFetch(`${base}/api/send-to-navidrome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        tracks: [track],
        destinationDir: targetDir,
        navidromeUser: navUser,
        navidromePass: navPass,
        navidromeUrl: navUrl
      })
    }),
    (msg) => {
      if (done) return;
      if (msg.type === 'track_progress') {
        setTrackProgress(track.id, msg.data.pct);
        setProgress(Math.round(msg.data.pct * 0.9), `Sending to Navidrome: ${track.title}...`);
      } else if (msg.type === 'fallback') {
        notifyFallback(msg.data.title);
      } else if (msg.type === 'track_start') {
        setTrackProgress(track.id, 0);
        setProgress(3, `Sending to Navidrome: ${track.title}...`);
      } else if (msg.type === 'track_done') {
        setTrackProgress(track.id, 100);
        hideTrackProgress(track.id);
        setProgress(95, `Finalizing: ${track.title}...`);
        markTrackSentToNav(track.id);
        showToast(`Sent "${track.title}" to Navidrome`);
        logActivity(`[Navidrome] ✓ Sent: ${track.title}`);
      } else if (msg.type === 'track_fail') {
        hideTrackProgress(track.id);
        setProgress(0, `❌ Failed: ${track.title}`);
        hideProgress(3000);
        showToast(`❌ Failed to send "${track.title}": ${msg.data.error}`);
        logActivity(`[Navidrome Error] ${track.title}: ${msg.data.error}`);
        if (navBtn) { navBtn.disabled = false; navBtn.innerHTML = ICONS.sendNav; navBtn.title = 'Send to Navidrome'; }
        done = true;
      } else if (msg.type === 'done') {
        // scan triggered notification
        setProgress(100, `✓ Sent to Navidrome!`);
        if (msg.data.scanTriggered) showToast(`Sent "${track.title}" — library scan started`);
        hideProgress(2200);
        done = true;
      }
    },
    (err) => {
      if (done) return;
      hideTrackProgress(track.id);
      setProgress(0, `❌ ${err.message}`);
      hideProgress(3000);
      showToast(`❌ Navidrome error: ${err.message}`);
      logActivity(`[Navidrome Error] ${err.message}`);
      if (navBtn) { navBtn.disabled = false; navBtn.innerHTML = ICONS.sendNav; navBtn.title = 'Send to Navidrome'; }
    }
  );

  // Cancel button — aborts the SSE stream
  cancelBtn.onclick = () => {
    if (cancelStream) cancelStream();
    done = true;
    hideTrackProgress(track.id);
    hideProgress(0);
    showToast('⚠️ Navidrome send cancelled.');
    logActivity(`[Navidrome] Cancelled: ${track.title}`);
    if (navBtn) { navBtn.disabled = false; navBtn.innerHTML = ICONS.sendNav; navBtn.title = 'Send to Navidrome'; }
  };
}

// ─────────────────────────────────────────────────
// 3. Individual track download (one at a time)
// ─────────────────────────────────────────────────
async function triggerOnDemandDownload(track, card, base) {
  if (isSingleDownloading) {
    showToast('⚠️ Another download is in progress. Please wait.');
    return;
  }

  isSingleDownloading = true;
  showView('job');
  const btn = card.querySelector('.btn-download-action');
  if (btn) { btn.classList.add('downloading'); btn.textContent = 'Downloading...'; btn.disabled = true; }

  showProgress(`Downloading: ${track.title}...`);
  showTrackProgress(track.id);
  logActivity(`[Download] Starting: ${track.title} - ${track.artist || ''}`);

  const params = new URLSearchParams({
    title:      track.title,
    artist:     track.artist   || '',
    subtitle:   track.subtitle || '',
    album:      track.album    || '',
    year:       track.year     || '',
    coverArt:   track.coverArt || '',
    spotifyUrl: track.spotifyUrl || '',
    youtubeUrl: track.youtubeUrl || ''
  });

  const downloadUrl = `${base}/api/download-track?${params}`;
  let error = null;

  // Abort controller so the Cancel button can stop this download
  const abortController = new AbortController();
  cancelBtn.onclick = () => {
    abortController.abort();
  };

  try {
    const response = await apiFetch(downloadUrl, { headers: authHeaders(), signal: abortController.signal });

    // Notify if the server fell back to spotdl
    if (response.headers.get('X-Solora-Fallback') === 'spotdl') {
      notifyFallback(track.title);
    }

    if (!response.ok) {
      const txt = await response.text();
      throw new Error(txt || `Server error ${response.status}`);
    }

    // Stream the blob and show progress via content-length
    const contentLength = response.headers.get('Content-Length');
    const total = contentLength ? parseInt(contentLength) : 0;
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (total > 0) {
        const pct = Math.round((received / total) * 90);
        setProgress(pct, `Downloading: ${track.title}... (${Math.round(received / 1024)}KB)`);
        setTrackProgress(track.id, pct);
      } else {
        // No content-length — pulse bar
        const cur = parseFloat(progressBarFill.style.width) || 10;
        if (cur < 85) setProgress(cur + 3, `Downloading: ${track.title}...`);
      }
    }

    const sanitize = s => s.replace(/[\/\\?%*:|"<>]/g, '').trim();
    let safeTitle = sanitize(track.title || 'track');
    const safeArtist = sanitize(track.artist || '');
    if (safeArtist) {
      const artistPattern = new RegExp(`\\s*-\\s*${safeArtist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      safeTitle = safeTitle.replace(artistPattern, '').trim() || safeTitle;
    }

    setProgress(95, `Saving ${safeTitle}.mp3...`);
    setTrackProgress(track.id, 100);

    const blob = new Blob(chunks, { type: 'audio/mpeg' });
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = `${safeTitle}.mp3`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(objectUrl);

    setProgress(100, 'Download complete!');
    showToast(`Downloaded: ${track.title}`);
    logActivity(`[Download] ✓ Finished: ${track.title}`);
    markTrackAsDownloaded(track.id);
    hideProgress(2000);
  } catch (err) {
    error = err;
    if (err.name === 'AbortError') {
      showToast('⚠️ Download cancelled.');
      logActivity(`[Download] Cancelled: ${track.title}`);
      setProgress(0, 'Cancelled');
      hideProgress(0);
    } else {
      showToast(`❌ Error: ${err.message}`);
      logActivity(`[Download Error] ${err.message}`);
      setProgress(0, `❌ ${err.message}`);
      hideProgress(3000);
    }
  } finally {
    isSingleDownloading = false;
    hideTrackProgress(track.id);
    if (btn) {
      btn.classList.remove('downloading');
      btn.disabled = false; // always keep clickable so users can re-download
      if (!error && downloadedTrackIds.has(track.id)) {
        btn.classList.add('downloaded');
        btn.textContent = '✓ Downloaded';
      } else {
        btn.textContent = 'Download MP3';
      }
    }
  }
}
// ─────────────────────────────────────────────────
// Server config → auto-fill obvious defaults
// Everything here stays editable in Settings: values are only written into
// empty fields, and "Reset to defaults" clears your saved overrides.
// ─────────────────────────────────────────────────
let serverConfig = null;

const SETTING_KEYS = [
  'solora_server_url', 'solora_navidrome_url', 'solora_navidrome_dir',
  'solora_navidrome_user', 'solora_navidrome_pass', 'solora_bridge_enabled',
  'solora_bridge_url', 'solora_bridge_token', 'solora_search_source',
  'solora_spotify_client_id', 'solora_spotify_client_secret',
];

function setIfEmpty(input, value, label, filled) {
  if (!input || !value) return;
  if (input.value && input.value.trim()) return;
  input.value = value;
  filled.push(label);
}

function persistSetting(input, key, isCheckbox = false) {
  if (!input) return;
  const v = isCheckbox ? (input.checked ? 'true' : 'false') : input.value;
  if (v && v !== '') localStorage.setItem(key, v);
}

function renderToolsStatus(tools) {
  if (!toolsStatus) return;
  const missing = [];
  if (!tools?.ytdlp?.available) missing.push('yt-dlp');
  if (!tools?.ffmpeg?.available) missing.push('ffmpeg');

  if (!missing.length) {
    toolsStatus.className = 'settings-tools-status ok';
    toolsStatus.textContent = '✓ yt-dlp and ffmpeg detected — downloads ready.';
    return;
  }
  toolsStatus.className = 'settings-tools-status error';
  const cmds = missing.map(m => (m === 'yt-dlp' ? 'winget install yt-dlp' : 'winget install ffmpeg')).join(' ; ');
  toolsStatus.textContent = `⚠️ Missing: ${missing.join(', ')} — downloads will fail. Install and restart Solora:  ${cmds}`;
}

async function loadServerConfig() {
  const base = getBaseUrl();
  if (base === null) return;
  try {
    const res = await fetch(`${base}/api/config`);
    if (!res.ok) return;
    serverConfig = await res.json();
  } catch (_) {
    return;
  }

  // ── Search source selector (default comes from the server, user can change it) ──
  if (searchSourceSelect) {
    const sources = [{ id: 'auto', label: 'All sources' }, ...(serverConfig.search?.sources || [])];
    const saved = localStorage.getItem('solora_search_source') || serverConfig.search?.defaultSource || 'auto';
    searchSourceSelect.innerHTML = sources
      .map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}</option>`)
      .join('');
    searchSourceSelect.value = sources.some(s => s.id === saved) ? saved : 'auto';
    if (!searchSourceSelect.dataset.wired) {
      searchSourceSelect.dataset.wired = '1';
      searchSourceSelect.addEventListener('change', () => {
        localStorage.setItem('solora_search_source', searchSourceSelect.value);
        if (spotifySearchInput && spotifySearchInput.value.trim()) runSpotifySearch();
      });
    }
  }

  // ── Auto-fill empty settings with values the server already knows ──
  const filled = [];
  setIfEmpty(navidromeUrlInput, serverConfig.navidrome?.url, 'Navidrome URL', filled);
  setIfEmpty(navidromeUserInput, serverConfig.navidrome?.user, 'Navidrome user', filled);
  setIfEmpty(navidromeDirInput, serverConfig.navidrome?.dir, 'music directory', filled);

  // The bridge obviously lives on the same address this page was opened from
  if (serverConfig.bridge?.enabled) {
    setIfEmpty(bridgeUrlInput, window.location.origin, 'bridge URL', filled);
    if (bridgeEnabledToggle && !bridgeEnabledToggle.checked) {
      bridgeEnabledToggle.checked = true;
      filled.push('bridge playback');
    }
  }

  // Keep the auto-filled values after a reload (still editable in Settings)
  persistSetting(navidromeUrlInput, 'solora_navidrome_url');
  persistSetting(navidromeUserInput, 'solora_navidrome_user');
  persistSetting(navidromeDirInput, 'solora_navidrome_dir');
  persistSetting(bridgeUrlInput, 'solora_bridge_url');
  persistSetting(bridgeEnabledToggle, 'solora_bridge_enabled', true);

  renderToolsStatus(serverConfig.tools);
  updateRailStatus();

  if (filled.length) {
    logActivity(`[Config] Auto-filled from server: ${filled.join(', ')}`);
  }
  if (serverConfig.authRequired && !sessionStorage.getItem('solora_app_password')) {
    showToast('🔑 This server is password protected — enter the Solora app password in Settings.', 8000);
  }
  if (navidromeUrlInput?.value.trim() && navidromeUserInput?.value.trim()) {
    testNavidromeConnection(true);
  }
  if (serverConfig.tools && !serverConfig.tools.ytdlp?.available) {
    showToast('⚠️ yt-dlp is not installed on the server — downloads will fail until you install it.', 8000);
  }
}

if (resetDefaultsBtn) {
  resetDefaultsBtn.addEventListener('click', () => {
    if (!confirm('Clear your saved settings and refill with the server defaults?')) return;
    SETTING_KEYS.forEach(k => localStorage.removeItem(k));
    [navidromeUrlInput, navidromeUserInput, navidromeDirInput, bridgeUrlInput, bridgeTokenInput,
     spotifyClientIdInput, spotifyClientSecretInput, serverInput].forEach(i => { if (i) i.value = ''; });
    if (bridgeEnabledToggle) bridgeEnabledToggle.checked = false;
    showView('find');
updateRailStatus();
loadServerConfig();
    showToast('↺ Settings reset to server defaults.');
  });
}

loadServerConfig();

// ─────────────────────────────────────────────────
// Preview player — 30s catalogue preview, or the whole song streamed live
// ─────────────────────────────────────────────────
const previewAudio = new Audio();
previewAudio.preload = 'none';

const playerBar    = document.getElementById('playerBar');
const playerArt    = document.getElementById('playerArt');
const playerTitle  = document.getElementById('playerTitle');
const playerSub    = document.getElementById('playerSub');
const playerFill   = document.getElementById('playerFill');
const playerToggle = document.getElementById('playerToggle');
const playerMode30 = document.getElementById('playerMode30');
const playerModeFull = document.getElementById('playerModeFull');

let playerTrack = null;
let playerMode = '30';
let playerLoadingTimer = null;

function streamUrlFor(track) {
  const params = new URLSearchParams({
    title: track.title || '',
    artist: track.artist || '',
    youtubeUrl: track.youtubeUrl || '',
  });
  return `${getBaseUrl() || ''}/api/stream?${params}`;
}

function canPreview30(track) { return !!(track && track.previewUrl); }
function canPlayFull(track)  { return !!(track && (track.youtubeUrl || track.title)); }

function paintPlayer() {
  if (!playerBar) return;
  if (!playerTrack) { playerBar.classList.add('hidden'); return; }

  playerBar.classList.remove('hidden');
  if (playerArt) playerArt.src = playerTrack.coverArt || 'solora-icon.jpg';
  if (playerTitle) playerTitle.textContent = playerTrack.title || 'Unknown title';
  if (playerSub) {
    playerSub.textContent = playerMode === '30'
      ? '30 second preview'
      : 'Full song · streamed live';
  }
  if (playerMode30) {
    playerMode30.disabled = !canPreview30(playerTrack);
    playerMode30.setAttribute('aria-pressed', playerMode === '30' ? 'true' : 'false');
  }
  if (playerModeFull) {
    playerModeFull.disabled = !canPlayFull(playerTrack);
    playerModeFull.setAttribute('aria-pressed', playerMode === 'full' ? 'true' : 'false');
  }
  if (playerToggle) {
    playerToggle.innerHTML = previewAudio.paused ? ICONS.play : ICONS.pause;
    playerToggle.setAttribute('aria-label', previewAudio.paused ? 'Play' : 'Pause');
  }
  document.querySelectorAll('.btn-play-action').forEach(b => {
    const on = playerTrack && b.dataset.id === playerTrack.id && !previewAudio.paused;
    b.classList.toggle('playing', !!on);
  });
}

function loadPlayerSource() {
  if (!playerTrack) return;
  const use30 = playerMode === '30' && canPreview30(playerTrack);
  if (playerMode === '30' && !use30) playerMode = canPlayFull(playerTrack) ? 'full' : '30';

  previewAudio.src = use30 ? playerTrack.previewUrl : streamUrlFor(playerTrack);
  previewAudio.currentTime = 0;
}

function playPreview(track, mode) {
  if (!track || !playerBar) return;
  const wanted = mode || (canPreview30(track) ? '30' : 'full');

  // tapping the same row's play button toggles
  if (playerTrack && playerTrack.id === track.id && !mode) {
    if (previewAudio.paused) previewAudio.play().catch(showPlayerError);
    else previewAudio.pause();
    paintPlayer();
    return;
  }

  playerTrack = track;
  playerMode = wanted;
  loadPlayerSource();
  paintPlayer();

  if (playerMode === 'full') {
    if (playerSub) playerSub.textContent = 'Starting the stream…';
    clearTimeout(playerLoadingTimer);
    playerLoadingTimer = setTimeout(() => {
      if (previewAudio.readyState < 2 && playerSub) playerSub.textContent = 'Finding the song…';
    }, 1800);
  }

  previewAudio.play().catch(err => {
    showPlayerError(err);
    paintPlayer();
  });
}

function showPlayerError(err) {
  logActivity(`[Preview] ${err?.message || 'Playback failed'}`);
  if (playerSub) playerSub.textContent = 'Could not play this one';
}

previewAudio.addEventListener('timeupdate', () => {
  if (!playerFill) return;
  if (previewAudio.duration && isFinite(previewAudio.duration)) {
    playerFill.style.width = `${(previewAudio.currentTime / previewAudio.duration) * 100}%`;
  }
});
previewAudio.addEventListener('playing', () => { clearTimeout(playerLoadingTimer); paintPlayer(); });
previewAudio.addEventListener('pause', paintPlayer);
previewAudio.addEventListener('ended', () => { if (playerFill) playerFill.style.width = '0%'; paintPlayer(); });

playerToggle?.addEventListener('click', () => {
  if (!playerTrack) return;
  if (!previewAudio.src) loadPlayerSource();
  if (previewAudio.paused) previewAudio.play().catch(showPlayerError);
  else previewAudio.pause();
  paintPlayer();
});

playerMode30?.addEventListener('click', () => {
  if (!playerTrack || !canPreview30(playerTrack)) return;
  playerMode = '30';
  loadPlayerSource();
  previewAudio.play().catch(showPlayerError);
  paintPlayer();
});

playerModeFull?.addEventListener('click', () => {
  if (!playerTrack || !canPlayFull(playerTrack)) return;
  playerMode = 'full';
  loadPlayerSource();
  previewAudio.play().catch(showPlayerError);
  paintPlayer();
});

// ─────────────────────────────────────────────────
// Library files — list, and fix a song's tags
// ─────────────────────────────────────────────────
const libraryList   = document.getElementById('libraryList');
const refreshLibraryBtn = document.getElementById('refreshLibraryBtn');
const tagDialog     = document.getElementById('tagDialog');
const tagTitle      = document.getElementById('tagTitle');
const tagArtist     = document.getElementById('tagArtist');
const tagAlbum      = document.getElementById('tagAlbum');
const tagYear       = document.getElementById('tagYear');
const tagDialogFile = document.getElementById('tagDialogFile');
const tagAutofill   = document.getElementById('tagAutofill');
const tagSave       = document.getElementById('tagSave');
const tagSuggest    = document.getElementById('tagSuggest');

let libraryFiles = [];
let editingFile = null;

function libraryDir() {
  return (navidromeDirInput?.value || localStorage.getItem('solora_navidrome_dir') || '').trim();
}

function formatBytes(n) {
  if (!n) return '';
  const mb = n / 1048576;
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}

async function loadLibraryFiles() {
  if (!libraryList) return;
  const dir = libraryDir();
  if (!dir) {
    libraryList.innerHTML = '<p class="hint">Set the music folder above, then open this list to fix a song\'s tags.</p>';
    return;
  }

  libraryList.innerHTML = '<p class="hint">Reading your music folder…</p>';
  try {
    const res = await apiFetch(`${getBaseUrl() || ''}/api/library?dir=${encodeURIComponent(dir)}`);
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || `Server ${res.status}`);

    libraryFiles = data.files || [];
    if (!libraryFiles.length) {
      libraryList.innerHTML = '<p class="hint">No audio files in that folder yet.</p>';
      return;
    }

    libraryList.innerHTML = '';
    libraryFiles.forEach(file => {
      const row = document.createElement('div');
      row.className = 'library-row';
      const t = file.tags || {};
      row.innerHTML = `
        <div class="library-name">
          <div class="library-title">${escapeHtml(t.title || file.name)}</div>
          <div class="library-meta">${escapeHtml([t.artist, t.album, t.year].filter(Boolean).join(' · ') || 'no tags')}</div>
        </div>
        <span class="library-size">${formatBytes(file.size)}</span>
        <button class="btn btn-quiet btn-sm" type="button">Fix</button>
      `;
      row.querySelector('button').addEventListener('click', () => openTagDialog(file));
      libraryList.appendChild(row);
    });
  } catch (err) {
    libraryList.innerHTML = `<p class="hint" style="color:var(--red)">${escapeHtml(err.message)}</p>`;
  }
}

function openTagDialog(file) {
  if (!tagDialog) return;
  editingFile = file;
  const t = file.tags || {};
  tagDialogFile.textContent = file.name;
  tagTitle.value = t.title || '';
  tagArtist.value = t.artist || '';
  tagAlbum.value = t.album || '';
  tagYear.value = t.year || '';
  tagSuggest.classList.add('hidden');
  tagSuggest.innerHTML = '';
  tagDialog.showModal();
}

tagAutofill?.addEventListener('click', async () => {
  const q = [tagTitle.value, tagArtist.value].filter(Boolean).join(' ').trim();
  if (!q) { showToast('Add a title or artist first, then look it up.'); return; }

  tagAutofill.disabled = true;
  tagAutofill.textContent = 'Looking up…';
  try {
    const res = await apiFetch(`${getBaseUrl() || ''}/api/library/find?title=${encodeURIComponent(tagTitle.value)}&artist=${encodeURIComponent(tagArtist.value)}`);
    const data = await res.json();
    const matches = data.matches || [];
    if (!matches.length) { showToast('No match found for that name.'); return; }

    tagSuggest.classList.remove('hidden');
    tagSuggest.innerHTML = '';
    matches.forEach(m => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `${m.title} — ${m.artist}${m.album ? ' · ' + m.album : ''}${m.year ? ' · ' + m.year : ''}`;
      b.addEventListener('click', () => {
        tagTitle.value = m.title || '';
        tagArtist.value = m.artist || '';
        tagAlbum.value = m.album || '';
        tagYear.value = m.year || '';
        tagSuggest.classList.add('hidden');
        showToast('Filled from the lookup — press Save to write it.');
      });
      tagSuggest.appendChild(b);
    });
  } catch (err) {
    showToast(`Lookup failed: ${err.message}`);
  } finally {
    tagAutofill.disabled = false;
    tagAutofill.textContent = 'Look up from the web';
  }
});

tagSave?.addEventListener('click', async () => {
  if (!editingFile) return;
  tagSave.disabled = true;
  try {
    const res = await apiFetch(`${getBaseUrl() || ''}/api/library/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dir: libraryDir(),
        name: editingFile.name,
        title: tagTitle.value,
        artist: tagArtist.value,
        album: tagAlbum.value,
        year: tagYear.value,
      }),
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || `Server ${res.status}`);
    editingFile.tags = data.tags;
    tagDialog.close();
    showToast(`Saved tags for ${data.tags.title || editingFile.name}`);
    loadLibraryFiles();
  } catch (err) {
    showToast(`Could not save: ${err.message}`);
  } finally {
    tagSave.disabled = false;
  }
});

refreshLibraryBtn?.addEventListener('click', loadLibraryFiles);

// load the file list when the Library view opens
document.querySelector('.nav-item[data-view="library"]')?.addEventListener('click', () => {
  setTimeout(loadLibraryFiles, 50);
});

// ─────────────────────────────────────────────────
// Stream bridge — auto-fill URL + token so it just works
// ─────────────────────────────────────────────────
async function initBridge() {
  try {
    const res = await apiFetch(`${getBaseUrl() || ''}/api/bridge-token`);
    if (!res.ok) return;
    const data = await res.json();

    if (bridgeEnabledToggle && data.enabled) {
      bridgeEnabledToggle.checked = true;
      localStorage.setItem('solora_bridge_enabled', 'true');
    }
    if (bridgeUrlInput && !bridgeUrlInput.value.trim() && data.url) {
      bridgeUrlInput.value = data.url;
      localStorage.setItem('solora_bridge_url', data.url);
    }
    if (bridgeTokenInput && !bridgeTokenInput.value.trim() && data.token) {
      bridgeTokenInput.value = data.token;
      localStorage.setItem('solora_bridge_token', data.token);
    }
    updateRailStatus();
  } catch (_) { /* bridge is optional */ }
}

initBridge();

const testBridgeBtn = document.getElementById('testBridgeBtn');
testBridgeBtn?.addEventListener('click', async () => {
  const { enabled, url, token } = getBridgeConfig();
  const show = (cls, msg) => { bridgeStatus.className = `navidrome-status ${cls}`; bridgeStatus.textContent = msg; };
  if (!enabled) return show('error', 'Bridge is off — enable it first.');
  if (!url || !token) return show('error', 'Bridge URL and token are needed.');

  testBridgeBtn.disabled = true;
  show('checking', 'Checking the bridge…');
  try {
    const res = await apiFetch(`${url.replace(/\/+$/, '')}/bridge/status?token=${encodeURIComponent(token)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Server ${res.status}`);
    show('success', `Bridge is live — ${data.activeStreams}/${data.maxConcurrent} streams in use.`);
  } catch (err) {
    show('error', `Bridge failed: ${err.message}`);
  } finally {
    testBridgeBtn.disabled = false;
  }
});

// Show how to point a Subsonic client at this server
(function showSubsonicInfo() {
  const urlInput = document.getElementById('subsonicUrlInput');
  const credsInput = document.getElementById('subsonicCredsInput');
  if (urlInput) urlInput.value = `${window.location.origin}/rest`;
  if (credsInput) credsInput.value = 'any username and password';
})();

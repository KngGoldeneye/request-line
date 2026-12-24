import { parseCommand } from './commands.js';
import { choose, mergeResults, searchQueries, norm } from './match.js';
import { api, search, login, logout, finishLogin, isLoggedIn, getClientId, setClientId, getToken, redirectUri } from './spotify.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let player = null;        // Spotify's in-browser player
let browserDevice = null; // its device id, once ready
let chosenDevice = null;  // where to play
let devicePicked = false; // true once you choose from the list
let now = null;           // { name, by, url, image, playing, position, duration, at }
let options = [];         // matches for the last request, best first
let optionIndex = 0;
let volume = 60;          // last known volume, 0 to 100

// ---------- What's on screen ----------

function say(text, bad = false) {
  $('reply').textContent = text;
  $('reply').classList.toggle('bad', bad);
}

function fail(e) {
  if (e.loggedOut) { showSetup(e.message); return; }
  say(e.message, true);
}

const describe = (o) => (o.by ? `${o.name} by ${o.by}` : o.name);

function showOptions() {
  const rest = options.map((o, i) => [o, i]).filter(([, i]) => i !== optionIndex).slice(0, 4);
  $('others').hidden = !rest.length;
  $('other-list').replaceChildren(...rest.map(([o, i]) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    const by = document.createElement('span');
    by.textContent = o.kind === 'artist' ? ' (artist)' : ` ${o.by}${o.kind === 'track' ? '' : ` (${o.kind})`}`;
    b.append(o.name, by);
    b.onclick = () => run(() => playOption(i));
    li.append(b);
    return li;
  }));
}

function showNow() {
  $('now').hidden = !now;
  $('app').classList.toggle('playing', Boolean(now?.playing));
  if (!now) return;
  $('track').textContent = now.name;
  $('track').href = now.url;
  $('artist').textContent = now.by;
  if (now.image) $('art').src = now.image; else $('art').removeAttribute('src');
  $('toggle').setAttribute('aria-label', now.playing ? 'Pause' : 'Play');
  $('toggle-icon').setAttribute('d', now.playing ? 'M8 5v14M16 5v14' : 'M7 5l12 7-12 7Z');
  showProgress();
}

const position = () => (now ? Math.min(now.duration, now.position + (now.playing ? Date.now() - now.at : 0)) : 0);
function showProgress() {
  if (now) $('bar').style.width = `${(position() / now.duration) * 100 || 0}%`;
}

function setNow(track, playing, pos, url) {
  now = track && {
    name: track.name, by: (track.artists || []).map((a) => a.name).join(', '), url,
    image: track.album?.images?.[0]?.url, playing, position: pos, duration: track.duration_ms, at: Date.now(),
  };
  showNow();
}

// ---------- Playback ----------

async function refreshNow() {
  const s = await api('GET', '/me/player');
  if (s?.device?.volume_percent != null) volume = s.device.volume_percent;
  setNow(s?.item, s?.is_playing, s?.progress_ms || 0, s?.item?.external_urls?.spotify);
}
const refreshSoon = () => setTimeout(() => refreshNow().catch(() => {}), 600);

async function loadDevices() {
  const { devices = [] } = (await api('GET', '/me/player/devices')) || {};
  const list = devices.filter((d) => d.id && d.id !== browserDevice && !d.is_restricted);
  if (browserDevice) list.unshift({ id: browserDevice, name: 'This browser' });
  const current = list.find((d) => d.id === chosenDevice);
  // Until you pick one: whatever is already playing, then this browser, then anything else.
  if (!current || !devicePicked) chosenDevice = (list.find((d) => d.is_active) || (current?.id === browserDevice && current) || list[0])?.id || null;
  $('device').replaceChildren(...(list.length ? list : [{ id: '', name: 'No device found' }]).map((d) => new Option(d.name, d.id, false, d.id === chosenDevice)));
}

// Every playback command goes to the chosen device, waking it up if it is asleep.
async function control(method, path, params = {}, body) {
  if (!chosenDevice) await loadDevices();
  if (!chosenDevice) throw new Error('Nothing to play on yet. Open Spotify on any device, or wait for this browser to get ready.');
  const url = `/me/player${path}?${new URLSearchParams({ ...params, device_id: chosenDevice })}`;
  try {
    await api(method, url, body);
  } catch (e) {
    if (e.status !== 404) throw e;
    await api('PUT', '/me/player', { device_ids: [chosenDevice], play: false });
    await wait(800);
    await api(method, url, body);
  }
  refreshSoon();
}

async function setVolume(v) {
  v = Math.max(0, Math.min(100, Math.round(v)));
  if (player && chosenDevice === browserDevice) await player.setVolume(v / 100);
  else await control('PUT', '/volume', { volume_percent: v });
  volume = v;
}

async function playOption(i) {
  const o = options[i];
  if (o.kind === 'track') {
    // Play it from its album so the music carries on after the song ends.
    try {
      if (!o.album) throw Object.assign(new Error(), { status: 400 });
      await control('PUT', '/play', {}, { context_uri: o.album, offset: { uri: o.uri } });
    } catch (e) {
      if (![400, 404].includes(e.status)) throw e;
      await control('PUT', '/play', {}, { uris: [o.uri] });
    }
  } else if (o.uris) await control('PUT', '/play', {}, { uris: o.uris });
  else await control('PUT', '/play', {}, { context_uri: o.uri });
  optionIndex = i;
  say(`Playing ${describe(o)}.`);
  showOptions();
}

async function find(request) {
  if (request.kind === 'liked') {
    const { items } = await api('GET', '/me/tracks?limit=50');
    const uris = items.map((x) => x.track?.uri).filter(Boolean);
    return uris.length ? [{ kind: 'songs', uris, name: 'your liked songs', by: '' }] : [];
  }
  if (request.kind === 'playlist') {
    const { items } = await api('GET', '/me/playlists?limit=50');
    const q = norm(request.query);
    const mine = items.filter((p) => p && norm(p.name).includes(q)).sort((a, b) => a.name.length - b.name.length)
      .map((p) => ({ kind: 'playlist', uri: p.uri, name: p.name, by: '' }));
    if (mine.length || request.mine) return mine;
  }
  const types = { track: ['track'], album: ['album'], artist: ['artist'], playlist: ['playlist'], vibe: ['track', 'artist', 'album', 'playlist'] }[request.kind] || ['track', 'artist', 'album'];
  const results = await Promise.all(searchQueries(request.query).map((q) => search(q, types)));
  return choose(request, mergeResults(results));
}

// ---------- Commands ----------

const actions = {
  async play({ request, shuffle }) {
    say('Looking for it…');
    const found = await find(request);
    if (!found.length) { say(request.query ? `Nothing on Spotify matched “${request.query}”. Try adding the artist's name.` : 'You have no liked songs yet. Ask for an artist instead.', true); return; }
    options = found;
    // Set shuffle first for an artist or album, so the first song is random too.
    if (shuffle) await control('PUT', '/shuffle', { state: true }).catch((e) => { if (e.status !== 404) throw e; });
    await playOption(0);
  },
  async queue({ request }) {
    say('Looking for it…');
    const [o] = await find({ ...request, kind: 'track' });
    if (!o) { say(`Nothing on Spotify matched “${request.query}”.`, true); return; }
    await control('POST', '/queue', { uri: o.uri });
    say(`Added ${describe(o)} to the queue.`);
  },
  async alternative() {
    if (optionIndex + 1 >= options.length) { say('No other matches. Ask again with the artist or album name.', true); return; }
    await playOption(optionIndex + 1);
  },
  async pause() { await control('PUT', '/pause'); say('Paused.'); },
  async resume() { await control('PUT', '/play'); say('Playing.'); },
  async next() { await control('POST', '/next'); say('Skipped.'); },
  async previous() { await control('POST', '/previous'); say('Went back a song.'); },
  async restart() { await control('PUT', '/seek', { position_ms: 0 }); say('From the top.'); },
  async seek({ by }) {
    await refreshNow();
    if (!now) { say('Nothing is playing.'); return; }
    await control('PUT', '/seek', { position_ms: Math.max(0, Math.round(position() + by * 1000)) });
    say(by > 0 ? `Skipped ahead ${by} seconds.` : `Went back ${-by} seconds.`);
  },
  async volume({ to, by }) { await setVolume(to ?? volume + by); say(`Volume ${volume}%.`); },
  async shuffle({ on }) { await control('PUT', '/shuffle', { state: on }); say(on ? 'Shuffle is on.' : 'Shuffle is off.'); },
  async repeat({ mode }) { await control('PUT', '/repeat', { state: mode }); say(mode === 'off' ? 'Repeat is off.' : 'Repeating this song.'); },
  async whatsPlaying() { await refreshNow(); say(now ? `This is ${describe(now)}.` : 'Nothing is playing.'); },
  async none() { say('Say something like “play Taylor Swift”.'); },
};

// One command at a time, in the order they were given.
let queue = Promise.resolve();
function run(fn) {
  player?.activateElement?.(); // browsers only allow sound after a click or key press
  queue = queue.then(fn).catch(fail);
  return queue;
}

function handle(text) {
  $('said').textContent = text;
  const command = parseCommand(text);
  return run(() => actions[command.type](command));
}

// ---------- Listening ----------

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let listener = null;

function listen() {
  if (listener) { listener.stop(); return; }
  if (!Recognition) { say('This browser can’t listen. Use Chrome, Edge or Safari, or type your request.', true); return; }
  player?.activateElement?.();
  const r = new Recognition();
  listener = r;
  r.lang = navigator.language || 'en-US';
  r.interimResults = true;
  let text = '';
  let error = null;
  r.onresult = (e) => {
    text = [...e.results].map((x) => x[0].transcript).join(' ').trim();
    $('said').textContent = text;
  };
  r.onerror = (e) => { error = e.error; };
  r.onend = () => {
    listener = null;
    showListening(false);
    if (text) { handle(text); return; }
    $('said').textContent = 'What do you want to hear?';
    const why = {
      'not-allowed': 'The microphone is blocked. Allow it from the address bar, then press the record again.',
      'audio-capture': 'No microphone found. Plug one in, or type your request.',
      network: 'Speech recognition is offline. Check your connection, or type your request.',
    }[error];
    say(why || 'Didn’t catch that. Press the record and try again.', Boolean(why));
  };
  try { r.start(); } catch (e) { listener = null; fail(e); return; }
  $('said').textContent = 'Listening…';
  say('');
  showListening(true);
}

function showListening(on) {
  $('app').classList.toggle('listening', on);
  $('mic').setAttribute('aria-pressed', on);
  $('mic').setAttribute('aria-label', on ? 'Stop listening' : 'Talk');
  // Turn this browser's music down so the microphone hears you, not the song.
  if (player && browserDevice) player.setVolume((on ? volume * 0.15 : volume) / 100).catch(() => {});
}

// ---------- Start-up ----------

function showSetup(error = '') {
  player?.disconnect();
  player = browserDevice = null;
  $('app').hidden = $('now').hidden = $('account').hidden = true;
  $('setup').hidden = false;
  $('setup-error').textContent = error;
  $('redirect').textContent = redirectUri();
  $('client-id').value = getClientId();
  $('setup-id').hidden = Boolean(getClientId()) && !error;
}

function startPlayer() {
  window.onSpotifyWebPlaybackSDKReady = () => {
    player = new window.Spotify.Player({ name: 'Request Line', volume: volume / 100, getOAuthToken: (cb) => getToken().then(cb).catch(fail) });
    player.addListener('ready', ({ device_id }) => { browserDevice = device_id; loadDevices().catch(fail); });
    player.addListener('not_ready', () => { browserDevice = null; loadDevices().catch(() => {}); });
    player.addListener('player_state_changed', (s) => {
      const t = s?.track_window?.current_track;
      if (t) setNow({ ...t, duration_ms: s.duration }, !s.paused, s.position, t.id ? `https://open.spotify.com/track/${t.id}` : 'https://open.spotify.com');
    });
    player.addListener('account_error', () => say('Playing in this browser needs Spotify Premium.', true));
    player.addListener('initialization_error', () => say('This browser can’t play Spotify. Open Spotify on another device and pick it under “Play on”.', true));
    player.addListener('authentication_error', () => say('Spotify did not accept the login. Disconnect, then connect again.', true));
    player.addListener('playback_error', () => say('Spotify couldn’t play that one. Try another.', true));
    player.connect();
  };
  if (window.Spotify) { window.onSpotifyWebPlaybackSDKReady(); return; }
  const s = document.createElement('script');
  s.src = 'https://sdk.scdn.co/spotify-player.js';
  s.onerror = () => say('The in-browser player didn’t load. You can still play on another Spotify device.', true);
  document.head.append(s);
}

function showApp() {
  $('setup').hidden = true;
  $('app').hidden = $('account').hidden = false;
  startPlayer();
  loadDevices().catch(fail);
  refreshNow().catch(() => {});
}

$('connect').onsubmit = (e) => { e.preventDefault(); setClientId($('client-id').value.trim()); login(); };
$('copy').onclick = async () => { await navigator.clipboard.writeText($('redirect').textContent); $('copy').textContent = 'Copied'; };
$('logout').onclick = () => { logout(); showSetup(); };
$('type').onsubmit = (e) => { e.preventDefault(); const t = $('typed').value.trim(); if (t) { $('typed').value = ''; handle(t); } };
$('mic').onclick = listen;
$('prev').onclick = () => run(actions.previous);
$('next').onclick = () => run(actions.next);
$('toggle').onclick = () => run(now?.playing ? actions.pause : actions.resume);
$('device').onfocus = () => loadDevices().catch(() => {});
$('device').onchange = (e) => run(async () => {
  chosenDevice = e.target.value;
  devicePicked = true;
  await api('PUT', '/me/player', { device_ids: [chosenDevice], play: Boolean(now?.playing) });
  refreshSoon();
});
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.repeat && !$('app').hidden && !e.target.closest('input, select, button, a')) { e.preventDefault(); listen(); }
});

setInterval(showProgress, 500);
// This browser reports its own changes. Other devices have to be asked, so ask sparingly.
setInterval(() => {
  if (!$('app').hidden && !document.hidden && chosenDevice && chosenDevice !== browserDevice) refreshNow().catch(() => {});
}, 15_000);

try {
  await finishLogin();
  if (isLoggedIn()) showApp(); else showSetup();
} catch (e) {
  showSetup(e.message);
}

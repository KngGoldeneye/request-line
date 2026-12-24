import { parseCommand, findWake } from './commands.js';
import { canListen, createListener } from './listen.js';
import { spotifyLink, youtubeLink } from './free.js';
import { choose, mergeResults, searchQueries, norm } from './match.js';
import { YOUTUBE_KEY } from './config.js';
import { createYouTube } from './youtube.js';
import { api, search, login, logout, finishLogin, isLoggedIn, getClientId, setClientId, getToken, redirectUri } from './spotify.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const setting = (key, value) => (value === undefined ? localStorage.getItem(`request-line.${key}`) || '' : localStorage.setItem(`request-line.${key}`, value));
const name = () => setting('name') || 'Bob';
const isYouTube = () => setting('plan') === 'youtube';
const isFree = () => setting('plan') === 'free' || isYouTube(); // needs no Spotify login
const hasTube = () => isYouTube() && Boolean(YOUTUBE_KEY); // YouTube can play by itself

let listening = false;
let player = null;        // Spotify's in-browser player
let browserDevice = null; // its device id, once ready
let chosenDevice = null;  // where to play
let devicePicked = false; // true once you choose from the list
let now = null;           // { name, by, url, image, playing, position, duration, at }
let options = [];         // matches for the last request, best first
let optionIndex = 0;
let volume = 60;          // last known volume, 0 to 100

// ---------- What's on screen ----------

function say(text, bad = false, aloud = bad) {
  $('open').hidden = true;
  $('reply').textContent = text;
  $('reply').classList.toggle('bad', bad);
  if (aloud) speak(text);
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
    b.onclick = () => run(() => (hasTube() ? tube.pick(i) : playOption(i)));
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
  async whatsPlaying() { await refreshNow(); say(now ? `This is ${describe(now)}.` : 'Nothing is playing.', false, true); },
  async none() { say(example()); },
};

// One command at a time, in the order they were given.
let queue = Promise.resolve();
function run(fn) {
  player?.activateElement?.(); // browsers only allow sound after a click or key press
  queue = queue.then(fn).catch(fail);
  return queue;
}

function handle(text) {
  text = findWake(text, name())?.command || text; // typing the name is fine too
  $('said').textContent = text;
  const command = parseCommand(text);
  if (hasTube()) {
    return run(() => (tube.actions[command.type] || actions.none)(command).catch((e) => {
      if (!e.useLink || !command.request) throw e;
      const opened = handleFree(command); // the search can still open on YouTube's own site
      const link = $('open').href;
      say(`${e.message} ${opened ? 'I opened a search on YouTube instead.' : 'Use the link to search on YouTube instead.'}`, true);
      $('open').href = link;
      $('open').hidden = false;
    }));
  }
  if (isFree()) { handleFree(command); return undefined; }
  return run(() => actions[command.type](command));
}

// ---------- YouTube ----------

const tube = createYouTube($('video'), YOUTUBE_KEY, {
  say,
  change(state) { now = state; showNow(); },
  options(list, i) {
    options = list.map((v) => ({ kind: 'track', name: v.title, by: v.channel }));
    optionIndex = i;
    showOptions();
  },
});

// ---------- Without Premium ----------

// Nothing here needs a key or a login. It can only open pages, not control them.
function handleFree({ type, request }) {
  const site = isYouTube() ? 'YouTube' : 'Spotify';
  if (type === 'none') { say(example()); return; }
  if (type !== 'play' && type !== 'queue') { say(`I can’t do that from here. Use the buttons in ${site}.`, true); return; }
  const url = isYouTube() ? youtubeLink(request) : spotifyLink(request);
  const what = request.kind === 'liked' ? 'your liked songs' : request.query;
  const tab = window.open(url, 'request-line-music');
  if (tab) say(`Opened ${what} in ${site}. ${isYouTube() ? 'Pick a video' : 'Press play'} there.`, false, true);
  else say(`Your browser blocked the ${site} tab. Allow pop-ups for this page, or use the link.`, true);
  $('open').href = url;
  $('open').textContent = `Open it in ${site}`;
  $('open').hidden = false;
  return Boolean(tab);
}

// ---------- Listening ----------

const example = () => (listening ? `Say “${name()}, play Taylor Swift”.` : `Press the record, then say “${name()}, play Taylor Swift”.`);

const listener = createListener(name, {
  state(on, awake) {
    if (on !== listening) { listening = on; if (on) $('said').textContent = 'I’m listening'; else if (!awake) $('said').textContent = 'What do you want to hear?'; say(example()); }
    $('app').classList.toggle('listening', on);
    if (on && !awake && $('app').classList.contains('awake')) { $('said').textContent = 'I’m listening'; say(example()); }
    $('app').classList.toggle('awake', awake);
    $('mic').setAttribute('aria-pressed', on);
    $('mic').setAttribute('aria-label', on ? 'Stop listening' : 'Start listening');
    // Turn this browser's music down so the microphone hears you, not the song.
    tube.duck(awake);
    if (player && browserDevice) player.setVolume((awake ? volume * 0.15 : volume) / 100).catch(() => {});
  },
  heard(text) { $('said').textContent = text || 'Yes?'; $('reply').textContent = ''; },
  command: handle,
  error(code) {
    say({
      'audio-capture': 'No microphone found. Plug one in, or type your request.',
      network: 'Speech recognition is offline. Check your connection, or type your request.',
      'language-not-supported': 'This browser can’t recognise your language. Type your request instead.',
      failed: 'The microphone didn’t start. Reload the page and try again.',
    }[code] || 'The microphone is blocked. Allow it from the address bar, then press the record again.', true);
  },
});

function toggleListening() {
  if (!canListen) { say('This browser can’t listen. Use Chrome, Edge or Safari, or type your request.', true); return; }
  player?.activateElement?.();
  listener.toggle();
}

// Says a reply out loud, with the microphone off so it doesn't hear itself.
function speak(text) {
  if (!listening || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text);
  let done = false;
  const finish = () => { if (!done) { done = true; listener.resume(); } };
  u.onend = u.onerror = finish;
  setTimeout(finish, 2000 + text.length * 90); // some browsers never report the end
  listener.pause();
  speechSynthesis.speak(u);
}

// ---------- Start-up ----------

function showSetup(error = '') {
  listener.stop();
  tube.stop();
  player?.disconnect();
  player = browserDevice = chosenDevice = now = null;
  devicePicked = false;
  $('app').hidden = $('now').hidden = $('account').hidden = true;
  $('app').classList.remove('playing');
  $('setup').hidden = false;
  $('setup-error').textContent = error;
  $('redirect').textContent = redirectUri();
  $('client-id').value = getClientId();
  $('name').value = setting('name');
  for (const r of $('connect').elements.plan) r.checked = r.value === setting('plan');
  showPlan();
}

function showPlan() {
  const premium = $('connect').elements.plan.value === 'premium';
  $('setup-id').hidden = !premium;
  $('client-id').required = premium;
  $('logout').hidden = !isLoggedIn();
  $('save').textContent = premium && !isLoggedIn() ? 'Connect Spotify' : 'Start';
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
  $('said').textContent = 'What do you want to hear?';
  $('others').hidden = true;
  $('device-label').hidden = isFree();
  $('app').classList.toggle('tube', hasTube());
  if (hasTube()) tube.preload();
  say(example());
  if (isFree()) return;
  startPlayer();
  loadDevices().catch(fail);
  refreshNow().catch(() => {});
}

if (YOUTUBE_KEY) $('youtube-about').textContent = 'No setup. Your assistant finds the song and plays it here by itself, and can pause, skip and change the volume.';
$('connect').onchange = showPlan;
$('connect').onsubmit = (e) => {
  e.preventDefault();
  const id = $('client-id').value.trim();
  setting('plan', e.target.elements.plan.value);
  setting('name', $('name').value.trim());
  if (isFree()) { showApp(); return; }
  if (isLoggedIn() && id === getClientId()) { showApp(); return; }
  setClientId(id);
  login();
};
$('settings').onclick = () => showSetup();
$('copy').onclick = async () => { await navigator.clipboard.writeText($('redirect').textContent); $('copy').textContent = 'Copied'; };
$('logout').onclick = () => { logout(); showPlan(); };
$('type').onsubmit = (e) => { e.preventDefault(); const t = $('typed').value.trim(); if (t) { $('typed').value = ''; handle(t); } };
$('mic').onclick = toggleListening;
const controls = () => (hasTube() ? tube.actions : actions);
$('prev').onclick = () => run(controls().previous);
$('next').onclick = () => run(controls().next);
$('toggle').onclick = () => run(now?.playing ? controls().pause : controls().resume);
$('device').onfocus = () => loadDevices().catch(() => {});
$('device').onchange = (e) => run(async () => {
  chosenDevice = e.target.value;
  devicePicked = true;
  await api('PUT', '/me/player', { device_ids: [chosenDevice], play: Boolean(now?.playing) });
  refreshSoon();
});
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.repeat && !$('app').hidden && !e.target.closest('input, select, button, a')) { e.preventDefault(); toggleListening(); }
});

setInterval(showProgress, 500);
// This browser reports its own changes. Other devices have to be asked, so ask sparingly.
setInterval(() => {
  if (!isFree() && !$('app').hidden && !document.hidden && chosenDevice && chosenDevice !== browserDevice) refreshNow().catch(() => {});
}, 15_000);

try {
  await finishLogin();
  if (setting('name') && (isFree() || (setting('plan') === 'premium' && isLoggedIn()))) showApp(); else showSetup();
} catch (e) {
  showSetup(e.message);
}

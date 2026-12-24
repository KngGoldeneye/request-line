// Searches YouTube and controls its official player.
import { norm, rankItems } from './match.js';

const EXTRA = { artist: ' songs', album: ' full album', playlist: ' playlist', vibe: ' music' };
const NOT_MUSIC = /\b(reaction|reacts|tutorial|lesson|how to play|behind the scenes|interview|trailer|parody|1 hour|10 hours)\b/;
const KEEP_FOR = 7 * 24 * 60 * 60 * 1000; // remember searches for a week to save the daily limit

export const cleanChannel = (s) => s.replace(/ - Topic$/, '').replace(/\s*VEVO$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2');
// "Wham! - Last Christmas (Official Video)" on some channel -> "Wham!"
const artistOf = (v) => (/( - Topic|VEVO)$/i.test(v.channel) ? cleanChannel(v.channel) : v.title.match(/^(.+?) [-–—] /)?.[1] || cleanChannel(v.channel));

export function rankVideos(request, videos) {
  const items = videos.map((v) => ({ name: v.title, artists: [{ name: cleanChannel(v.channel) }, { name: artistOf(v) }], video: v }));
  return rankItems(request.query, items).map(({ item, score }) => {
    const title = norm(item.name);
    if (/( - Topic|VEVO)$/i.test(item.video.channel) || /\bofficial\b/.test(title)) score += 0.15;
    if (NOT_MUSIC.test(title) && !NOT_MUSIC.test(norm(request.query))) score -= 0.4;
    return { video: item.video, score };
  }).sort((a, b) => b.score - a.score).map((x) => x.video);
}

// Should the other results play afterwards? Yes for an artist or a mood, no for one song.
export function isMix(request, videos) {
  if (['artist', 'vibe', 'playlist'].includes(request.kind)) return true;
  if (request.kind !== 'any' || !videos.length) return false;
  const q = norm(request.query).replace(/ /g, '');
  return videos.filter((v) => norm(cleanChannel(v.channel)).replace(/ /g, '') === q).length / videos.length >= 0.3;
}

function readCache(q) {
  try {
    const hit = JSON.parse(localStorage.getItem('request-line.searches') || '{}')[q];
    return hit && Date.now() - hit.at < KEEP_FOR ? hit.videos : null;
  } catch { return null; }
}
function writeCache(q, videos) {
  try {
    const all = JSON.parse(localStorage.getItem('request-line.searches') || '{}');
    all[q] = { at: Date.now(), videos };
    const recent = Object.entries(all).filter(([, v]) => Date.now() - v.at < KEEP_FOR).sort((a, b) => b[1].at - a[1].at).slice(0, 60);
    localStorage.setItem('request-line.searches', JSON.stringify(Object.fromEntries(recent)));
  } catch { /* storage is full or off, so just search again next time */ }
}

const plain = (s) => new DOMParser().parseFromString(s, 'text/html').documentElement.textContent; // titles arrive as "Rock &amp; Roll"

async function searchVideos(request, key) {
  const q = request.query + (EXTRA[request.kind] || '');
  const saved = readCache(q);
  if (saved) return saved;
  const res = await fetch('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams({
    part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', videoSyndicated: 'true', safeSearch: 'strict', maxResults: '25', q, key,
  }));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data.error?.errors?.[0]?.reason || '';
    if (res.status === 429 || /quota|limit/i.test(reason)) throw Object.assign(new Error('Today’s shared YouTube searches are used up. They reset at midnight Pacific time.'), { useLink: true });
    throw Object.assign(new Error(`YouTube didn’t accept the key${data.error?.message ? `: ${plain(data.error.message)}` : '.'}`), { useLink: true });
  }
  const videos = (data.items || []).filter((x) => x.id?.videoId).map((x) => ({ id: x.id.videoId, title: plain(x.snippet.title), channel: plain(x.snippet.channelTitle) }));
  writeCache(q, videos);
  return videos;
}

let loading = null;
function loadApi() {
  loading ??= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { loading = null; s.remove(); reject(new Error('YouTube didn’t load. It may be blocked on this computer or network.')); };
    document.head.append(s);
  });
  return loading;
}

// on: { change(now), say(text, bad), options(list, index) }
export function createYouTube(box, key, on) {
  let player = null;
  let ready = null;
  let options = [];   // matches for the last request
  let index = 0;
  let current = null;
  let upcoming = [];
  let history = [];
  let repeat = false;
  let failures = 0;
  let volume = 60;
  let ducked = false;
  let check = null;

  const applyVolume = () => player?.setVolume?.(ducked ? volume * 0.15 : volume);
  const report = () => on.change(current && {
    name: current.title, by: cleanChannel(current.channel), url: `https://www.youtube.com/watch?v=${current.id}`,
    image: `https://i.ytimg.com/vi/${current.id}/default.jpg`, playing: [1, 3].includes(player?.getPlayerState?.()),
    position: (player?.getCurrentTime?.() || 0) * 1000, duration: (player?.getDuration?.() || 0) * 1000, at: Date.now(),
  });

  async function start(video, remember = true) {
    const YT = await loadApi();
    if (remember && current) history.push(current);
    current = video;
    box.hidden = false;
    if (!player) {
      const el = document.createElement('div');
      box.replaceChildren(el);
      ready = new Promise((resolve) => {
        player = new YT.Player(el, {
          width: '100%', height: '100%', videoId: video.id, playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
          events: { onReady: () => { applyVolume(); player.playVideo(); resolve(); }, onStateChange: changed, onError: broken },
        });
      });
      await ready;
    } else { await ready; player.loadVideoById(video.id); applyVolume(); }
    report();
    clearTimeout(check);
    check = setTimeout(() => {
      if ([-1, 5].includes(player?.getPlayerState?.())) on.say('Your browser stopped it starting by itself. Press play on the video once.', true);
    }, 5000);
  }

  function changed({ data }) {
    if (data === 1) failures = 0;
    if (data === 0) { // finished
      if (repeat) { player.seekTo(0, true); player.playVideo(); return; }
      if (upcoming.length) { start(upcoming.shift()).catch((e) => on.say(e.message, true)); return; }
    }
    report();
  }

  // Some videos can't play outside YouTube, so move on to the next match.
  function broken() {
    failures += 1;
    const spare = upcoming.shift() || options[index + 1];
    if (failures > 5 || !spare) { on.say('YouTube wouldn’t play that one here. Ask for a different version.', true); return; }
    index = Math.max(index, options.indexOf(spare));
    start(spare, false).then(() => { on.say(`Playing ${spare.title}.`); on.options(options, index); }).catch((e) => on.say(e.message, true));
  }

  const need = () => { if (!current || !player) throw new Error('Nothing is playing yet. Ask for a song first.'); };
  async function find(request) {
    if (request.kind === 'liked' || request.mine) { on.say('I can’t see your YouTube account. Ask for a song or an artist instead.', true); return []; }
    on.say('Looking for it…');
    const found = rankVideos(request, await searchVideos(request, key));
    if (!found.length) on.say(`Nothing on YouTube matched “${request.query}”.`, true);
    return found;
  }
  function mix(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  async function pick(i) {
    index = i;
    failures = 0;
    upcoming = upcoming.filter((v) => v !== options[i]);
    await start(options[i]);
    on.say(`Playing ${options[i].title}.`);
    on.options(options, i);
  }

  const actions = {
    async play({ request, shuffle }) {
      const found = await find(request);
      if (!found.length) return;
      options = shuffle ? mix(found) : found;
      repeat = false;
      upcoming = isMix(request, found) || shuffle ? options.slice(1) : [];
      await pick(0);
    },
    async queue({ request }) {
      const [v] = await find({ ...request, kind: 'any' });
      if (!v) return;
      if (!current) { options = [v]; await pick(0); return; }
      upcoming.unshift(v);
      on.say(`${v.title} is up next.`);
    },
    async alternative() {
      if (index + 1 >= options.length) { on.say('No other matches. Ask again with the artist’s name.', true); return; }
      await pick(index + 1);
    },
    async pause() { need(); player.pauseVideo(); on.say('Paused.'); },
    async resume() { need(); player.playVideo(); on.say('Playing.'); },
    async next() {
      need();
      if (!upcoming.length) { // after a single song, carry on with the same artist
        const more = await find({ kind: 'artist', query: artistOf(current).toLowerCase() });
        upcoming = more.filter((v) => v.id !== current.id && !history.some((h) => h.id === v.id));
        if (!upcoming.length) return;
      }
      const v = upcoming.shift();
      await start(v);
      on.say(`Playing ${v.title}.`);
    },
    async previous() {
      need();
      if (!history.length) { player.seekTo(0, true); on.say('From the top.'); return; }
      upcoming.unshift(current);
      const v = history.pop();
      await start(v, false);
      on.say(`Playing ${v.title}.`);
    },
    async restart() { need(); player.seekTo(0, true); player.playVideo(); on.say('From the top.'); },
    async seek({ by }) { need(); player.seekTo(Math.max(0, player.getCurrentTime() + by), true); on.say(by > 0 ? `Skipped ahead ${by} seconds.` : `Went back ${-by} seconds.`); },
    async volume({ to, by }) { volume = Math.max(0, Math.min(100, to ?? volume + by)); applyVolume(); on.say(`Volume ${volume}%.`); },
    async shuffle({ on: yes }) { if (yes) upcoming = mix(upcoming); on.say(yes ? 'Shuffled what’s coming up.' : 'Shuffle is off.'); },
    async repeat({ mode }) { repeat = mode !== 'off'; on.say(repeat ? 'Repeating this song.' : 'Repeat is off.'); },
    async whatsPlaying() { on.say(current ? `This is ${current.title}.` : 'Nothing is playing.', false, true); },
  };

  return {
    actions,
    pick,
    duck(yes) { ducked = yes; applyVolume(); },
    preload() { loadApi().catch((e) => on.say(e.message, true)); },
    stop() { clearTimeout(check); player?.destroy?.(); player = ready = current = null; upcoming = []; history = []; options = []; box.hidden = true; box.replaceChildren(); },
  };
}

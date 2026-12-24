// Picks the best thing to play from Spotify's search results.

const ORDINALS = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const VARIANT = /\b(karaoke|instrumental|tribute|cover|covers|remix|sped up|slowed|reverb|8d|lullaby|live|nightcore|in the style of|originally performed|made famous|acoustic|demo|ringtone|lofi|lo fi)\b/g;

export function norm(s) {
  return s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const words = (s) => norm(s).split(' ').filter((w) => w && !['the', 'a', 'an', 'of', 'in', 'and'].includes(w));

// "moonlight sonata 1st movement" -> { rest: "moonlight sonata", movement: 1 }
export function splitMovement(query) {
  const n = '(\\d+)(?:st|nd|rd|th)?|(' + Object.keys(ORDINALS).join('|') + ')';
  const mv = '(?:movement|mvmt|mvt|mov)\\.?';
  const m = query.match(new RegExp(`\\b(?:the )?(?:${n}) ${mv}(?: of)?(?!\\w)`, 'i')) || query.match(new RegExp(`\\b${mv} (?:${n})(?!\\w)`, 'i'));
  if (!m) return { rest: query, movement: null };
  const rest = (query.slice(0, m.index) + ' ' + query.slice(m.index + m[0].length)).replace(/[,\s]+/g, ' ').trim();
  return { rest, movement: m[1] ? Number(m[1]) : ORDINALS[m[2].toLowerCase()] };
}

// Which movement a track title says it is: "...: I. Adagio", "1st Movement", "Mvt. 2"
export function movementOf(title) {
  const spoken = splitMovement(title).movement;
  if (spoken) return spoken;
  const r = title.match(/(?:^|[\s:(\-–—])([IVX]+)(?:\.|:|\s-)\s?/) || title.match(/[:\-–—]\s([IVX]+)\s/);
  if (r && ROMAN.includes(r[1])) return ROMAN.indexOf(r[1]);
  const d = title.match(/[:\-–—]\s*(\d{1,2})\.\s/);
  return d ? Number(d[1]) : null;
}

// The searches to run. Track titles use Roman numerals for movements, so ask both ways.
export function searchQueries(query) {
  const { rest, movement } = splitMovement(query);
  return movement && ROMAN[movement] ? [query, `${rest} ${ROMAN[movement]}.`] : [query];
}

const coreTitle = (s) => s.replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '') || s;
const artistNames = (x) => (x.artists || []).map((a) => a.name).join(' ');

function coverage(want, have) {
  if (!want.length) return 0;
  const set = new Set(have);
  return want.filter((w) => set.has(w)).length / want.length;
}

function scoreWork(query, item, rank) {
  const { rest, movement } = splitMovement(query);
  const title = words(item.name);
  const artist = words(artistNames(item));
  const one = (q, by) => {
    const want = words(q);
    const pool = by ? title : [...title, ...artist];
    let s = 0.7 * coverage(want, pool) + 0.2 * coverage(title, want);
    if (norm(coreTitle(item.name)) === norm(q) || norm(item.name) === norm(q)) s += 0.25;
    if (by) s += 0.3 * coverage(words(by), artist) - 0.15;
    return s;
  };
  let s = one(rest);
  // "X by Y" may be a title and an artist, or a title that contains "by" ("Stand by Me").
  for (let i = rest.indexOf(' by '); i > 0; i = rest.indexOf(' by ', i + 1)) s = Math.max(s, one(rest.slice(0, i), rest.slice(i + 4)));
  if (movement) {
    const got = movementOf(item.name);
    s += got === movement ? 0.4 : got ? -0.6 : -0.1;
  }
  const label = norm(`${item.name} ${artistNames(item)} ${item.album?.name || ''}`);
  const asked = norm(query);
  if ((label.match(VARIANT) || []).some((v) => !asked.includes(v))) s -= 0.3;
  return s - rank * 0.015;
}

export function rankItems(query, items) {
  return items.map((item, i) => ({ item, score: scoreWork(query, item, i) })).sort((a, b) => b.score - a.score);
}

const image = (x) => x?.images?.[x.images.length > 1 ? 1 : 0]?.url || null;
export const asTrack = (t) => ({ kind: 'track', uri: t.uri, album: t.album?.uri, name: t.name, by: (t.artists || []).map((a) => a.name).join(', '), image: image(t.album) });
const asAlbum = (a) => ({ kind: 'album', uri: a.uri, name: a.name, by: (a.artists || []).map((x) => x.name).join(', '), image: image(a) });
const asArtist = (a) => ({ kind: 'artist', uri: a.uri, name: a.name, by: '', image: image(a) });
const asPlaylist = (p) => ({ kind: 'playlist', uri: p.uri, name: p.name, by: p.owner?.display_name || '', image: image(p) });

export function mergeResults(list) {
  const out = {};
  for (const type of ['tracks', 'artists', 'albums', 'playlists']) {
    const seen = new Set();
    // Spotify can return null entries, so drop those too.
    out[type] = list.flatMap((r) => r?.[type]?.items || []).filter((x) => x?.uri && !seen.has(x.uri) && seen.add(x.uri));
  }
  return out;
}

// Returns every sensible match, best first.
export function choose(request, results) {
  const { query, kind } = request;
  const { tracks, artists, albums, playlists } = results;
  const q = norm(query);
  const rankedTracks = rankItems(query, tracks);
  const rankedAlbums = rankItems(query, albums);
  const trackOut = rankedTracks.map((r) => asTrack(r.item));
  const albumOut = rankedAlbums.map((r) => asAlbum(r.item));

  const same = (a) => norm(a) === q || norm(a).replace(/^the /, '') === q.replace(/^the /, '');
  const exactArtist = artists.find((a) => same(a.name));
  const artistOut = (exactArtist ? [exactArtist, ...artists.filter((a) => a !== exactArtist)] : artists).map(asArtist);
  const listOut = [...playlists].sort((a, b) => coverage(words(query), words(b.name)) - coverage(words(query), words(a.name))).map(asPlaylist);

  // How much of the song search belongs to this artist or album? Searching "queen"
  // gives songs BY Queen; searching "hello" gives songs CALLED Hello.
  const share = (test) => (tracks.length ? tracks.filter(test).length / tracks.length : 0);
  const artistShare = (a) => share((t) => t.artists?.some((x) => x.id === a.id));

  let first;
  if (kind === 'track') first = trackOut;
  else if (kind === 'album') first = albumOut;
  else if (kind === 'artist') first = artistOut;
  else if (kind === 'playlist') first = listOut;
  else {
    const titled = tracks.some((t) => norm(coreTitle(t.name)) === q);
    const lead = exactArtist || artists[0];
    const best = rankedTracks[0]?.score ?? 0;
    const isArtist = lead && !splitMovement(query).movement && (exactArtist
      ? artistShare(lead) >= 0.3 || (kind === 'any' && !titled) // "some jazz" isn't a band called Jazz
      : best < 0.6 && artistShare(lead) >= 0.5); // misheard name, e.g. "billy eyelash"
    const album = albums.find((a) => same(coreTitle(a.name)));
    const isAlbum = album && !tracks.some((t) => norm(coreTitle(t.name)) === q && t.artists?.[0]?.id === album.artists?.[0]?.id)
      && (!titled || share((t) => t.album?.id === album.id) >= 0.3);

    if (isArtist) first = [artistOut.find((a) => a.uri === lead.uri), ...trackOut];
    else if (kind === 'vibe') first = [...listOut, ...trackOut];
    else if (isAlbum) first = [asAlbum(album), ...trackOut];
    else first = trackOut.length ? trackOut : [...albumOut, ...artistOut, ...listOut];
  }
  const seen = new Set();
  return first.filter((x) => {
    const key = `${x.kind}|${norm(x.name)}|${norm(x.by)}`;
    return !seen.has(key) && seen.add(key);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { spotifyLink, youtubeLink } from '../docs/free.js';
import { rankVideos, isMix } from '../docs/youtube.js';
import { parseCommand, findWake } from '../docs/commands.js';
import { choose, mergeResults, splitMovement, movementOf } from '../docs/match.js';

const track = (name, artist, album = 'Album') => ({ uri: `t:${name}:${artist}`, name, artists: [{ id: artist, name: artist }], album: { id: album, name: album, uri: `al:${album}` } });
const artist = (name) => ({ id: name, uri: `ar:${name}`, name });
const album = (name, by) => ({ id: name, uri: `al:${name}`, name, artists: [{ id: by, name: by }] });
const pick = (text, r) => choose(parseCommand(text).request, mergeResults([{ tracks: { items: r.tracks || [] }, artists: { items: r.artists || [] }, albums: { items: r.albums || [] }, playlists: { items: r.playlists || [] } }]))[0];

test('commands', () => {
  const cases = {
    'pause': 'pause', 'Stop the music.': 'pause', 'play': 'resume', 'next': 'next', 'play the next song': 'next', 'skip this song': 'next',
    'go back': 'previous', 'previous song': 'previous', 'not that one': 'alternative', "what's playing?": 'whatsPlaying', 'What song is this?': 'whatsPlaying',
    'start over': 'restart', 'shuffle': 'shuffle', 'repeat this song': 'repeat', 'queue Bohemian Rhapsody': 'queue', 'play Yesterday next': 'queue',
    'play Taylor Swift': 'play', 'Taylor Swift': 'play', 'play Stop by the Spice Girls': 'play', 'play Pause': 'play', 'back in black': 'play', 'play Volume': 'play',
    'skip ahead 30 seconds': 'seek', '': 'none',
  };
  for (const [text, type] of Object.entries(cases)) assert.equal(parseCommand(text).type, type, text);
  assert.equal(parseCommand('set the volume to 40%').to, 40);
  assert.equal(parseCommand('volume fifty').to, 50);
  assert.equal(parseCommand('turn it down').by, -15);
  assert.equal(parseCommand('rewind 10 seconds').by, -10);
  assert.equal(parseCommand('turn off shuffle').on, false);
});

test('requests', () => {
  const r = (t) => { const c = parseCommand(t); return [c.request.kind, c.request.query]; };
  assert.deepEqual(r('hey can you play Taylor Swift please'), ['any', 'taylor swift']);
  assert.deepEqual(r('play some songs by Queen'), ['artist', 'queen']);
  assert.deepEqual(r('play Taylor Swift songs'), ['vibe', 'taylor swift']);
  assert.deepEqual(r("play Adele's songs"), ['vibe', 'adele']);
  assert.deepEqual(r('play the album Rumours by Fleetwood Mac'), ['album', 'rumours by fleetwood mac']);
  assert.deepEqual(r('play my workout playlist'), ['playlist', 'workout']);
  assert.deepEqual(r('play my liked songs'), ['liked', '']);
  assert.equal(parseCommand('shuffle Taylor Swift').shuffle, true);
});

test('movements', () => {
  assert.deepEqual(splitMovement('moonlight sonata 1st movement'), { rest: 'moonlight sonata', movement: 1 });
  assert.deepEqual(splitMovement('the third movement of moonlight sonata'), { rest: 'moonlight sonata', movement: 3 });
  assert.equal(movementOf('Piano Sonata No. 14 in C-Sharp Minor, Op. 27 No. 2 "Moonlight": I. Adagio sostenuto'), 1);
  assert.equal(movementOf('Sonata No. 14 "Moonlight": III. Presto agitato'), 3);
  assert.equal(movementOf('Moonlight Sonata (1st Movement)'), 1);
  assert.equal(movementOf('Shake It Off'), null);
});

test('picks the artist for an artist name', () => {
  const tracks = [track('Cruel Summer', 'Taylor Swift'), track('Fearless', 'Taylor Swift'), track('Taylor Swift', 'Somebody')];
  assert.equal(pick('play taylor swift', { tracks, artists: [artist('Taylor Swift')] }).kind, 'artist');
  assert.equal(pick('play taylor swift songs', { tracks, artists: [artist('Taylor Swift')] }).kind, 'artist');
});

test('picks the right movement', () => {
  const n = 'Piano Sonata No. 14 in C-Sharp Minor, Op. 27 No. 2 "Moonlight": ';
  const tracks = [track(n + 'III. Presto agitato', 'Beethoven'), track(n + 'II. Allegretto', 'Beethoven'), track('Moonlight Sonata', 'Lullaby Band'), track(n + 'I. Adagio sostenuto', 'Beethoven')];
  assert.match(pick('play moonlight sonata 1st movement', { tracks, artists: [artist('Moonlight Sonata')] }).name, /I\. Adagio/);
  assert.match(pick('play moonlight sonata third movement', { tracks }).name, /III\. Presto/);
});

test('songs, not obscure artists with the same name', () => {
  const tracks = [track('Hello', 'Adele'), track('Hello', 'Lionel Richie'), track('Hello Again', 'X'), track('Hello', 'Y')];
  const got = pick('play hello', { tracks, artists: [artist('Hello')] });
  assert.equal(got.kind, 'track'); assert.equal(got.by, 'Adele');
  assert.equal(pick('play hello by lionel richie', { tracks }).by, 'Lionel Richie');
});

test('"by" inside a title', () => {
  const tracks = [track('Me!', 'Stand'), track('Stand by Me', 'Ben E. King'), track('Stand by Me', 'Oasis')];
  assert.equal(pick('play stand by me', { tracks }).by, 'Ben E. King');
  assert.equal(pick('play stand by me by oasis', { tracks }).by, 'Oasis');
});

test('avoids karaoke and covers unless asked', () => {
  const tracks = [track('Halo (Karaoke Version)', 'Sing Co'), track('Halo', 'Beyoncé')];
  assert.equal(pick('play halo', { tracks }).by, 'Beyoncé');
  assert.equal(pick('play halo karaoke', { tracks }).by, 'Sing Co');
});

test('album by name', () => {
  const tracks = [track('Come Together', 'The Beatles', 'Abbey Road'), track('Something', 'The Beatles', 'Abbey Road')];
  assert.equal(pick('play abbey road', { tracks, albums: [album('Abbey Road (Remastered)', 'The Beatles')] }).kind, 'album');
});

test('misheard artist, and null results', () => {
  const tracks = [track('bad guy', 'Billie Eilish'), track('Ocean Eyes', 'Billie Eilish'), null];
  assert.equal(pick('play billy eyelash', { tracks, artists: [null, artist('Billie Eilish')] }).name, 'Billie Eilish');
});

test('a genre gets a playlist, not a band with that name', () => {
  const r = { tracks: [track('Take Five', 'Dave Brubeck')], artists: [artist('Jazz')], playlists: [{ uri: 'p:1', name: 'Smooth Jazz' }] };
  assert.equal(pick('play some jazz', r).kind, 'playlist');
});

test('waits for its name', () => {
  const w = (t, n = 'Bob') => findWake(t, n)?.command ?? null;
  assert.equal(w('Bob, play Taylor Swift'), 'play Taylor Swift');
  assert.equal(w('hey bob pause'), 'pause');
  assert.equal(w('so anyway Bob play some jazz'), 'play some jazz');
  assert.equal(w('jon skip', 'John'), 'skip');
  assert.equal(w('John play John Lennon', 'John'), 'play John Lennon');
  assert.equal(w('Hey Bob'), '');
  for (const t of ['play Taylor Swift', 'Bob is outside', 'I saw Bob', 'play Bob Marley', 'bobby play a song']) assert.equal(w(t), null, t);
});

test('free plan links', () => {
  const l = (t) => spotifyLink(parseCommand(t).request);
  assert.equal(l('play AC/DC'), 'https://open.spotify.com/search/ac%2Fdc');
  assert.equal(l('play the album Rumours'), 'https://open.spotify.com/search/rumours/albums');
  assert.equal(l('play my liked songs'), 'https://open.spotify.com/collection/tracks');
});

test('youtube links', () => {
  const l = (t) => youtubeLink(parseCommand(t).request);
  assert.equal(l('play Last Christmas'), 'https://www.youtube.com/results?search_query=last%20christmas');
  assert.equal(l('play songs by AC/DC'), 'https://www.youtube.com/results?search_query=ac%2Fdc%20songs');
});

test('youtube picks', () => {
  const v = (title, channel) => ({ id: title, title, channel });
  const best = (t, list) => rankVideos(parseCommand(t).request, list)[0].title;
  assert.equal(best('play last christmas', [v('Last Christmas REACTION', 'Some Guy'), v('Last Christmas (Karaoke Version)', 'Sing King'), v('Wham! - Last Christmas (Official Video)', 'WhamVEVO')]), 'Wham! - Last Christmas (Official Video)');
  assert.match(best('play hello by lionel richie', [v('Adele - Hello (Official Music Video)', 'AdeleVEVO'), v('Lionel Richie - Hello (Official Music Video)', 'LionelRichieVEVO')]), /Lionel/);
  assert.match(best('play moonlight sonata 3rd movement', [v('Beethoven - Moonlight Sonata (1st Movement)', 'A'), v('Beethoven - Moonlight Sonata (3rd Movement)', 'B')]), /3rd/);
  const ts = [v('Taylor Swift - Fortnight', 'TaylorSwiftVEVO'), v('Cruel Summer', 'Taylor Swift'), v('x', 'y')];
  assert.equal(isMix(parseCommand('play taylor swift').request, ts), true);
  assert.equal(isMix(parseCommand('play cruel summer').request, ts), false);
});

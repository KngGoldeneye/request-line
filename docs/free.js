// Without Premium, requests open on Spotify's or YouTube's own site and the
// person presses play there. These are plain links, so nobody needs a key or login here.

const SECTION = { track: '/tracks', artist: '/artists', album: '/albums', playlist: '/playlists' };

export function spotifyLink({ kind, query }) {
  if (kind === 'liked') return 'https://open.spotify.com/collection/tracks';
  return `https://open.spotify.com/search/${encodeURIComponent(query)}${SECTION[kind] || ''}`;
}

const EXTRA = { artist: ' songs', album: ' full album', playlist: ' playlist', vibe: ' music' };

export function youtubeLink({ kind, query }) {
  if (kind === 'liked') return 'https://www.youtube.com/playlist?list=LL';
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query + (EXTRA[kind] || ''))}`;
}

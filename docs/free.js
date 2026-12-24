// Free plan: Spotify doesn't let other apps control playback, so requests
// open on Spotify's own site and the person presses play there.

const SECTION = { track: '/tracks', artist: '/artists', album: '/albums', playlist: '/playlists' };

export function spotifyLink({ kind, query }) {
  if (kind === 'liked') return 'https://open.spotify.com/collection/tracks';
  return `https://open.spotify.com/search/${encodeURIComponent(query)}${SECTION[kind] || ''}`;
}

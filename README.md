# Request Line

Tell it what to play and it plays it on your Spotify. Talk or type.

## Before you start

- **Spotify Premium** is required. Spotify doesn't let free accounts control playback from other apps.
- **Spotify's rules on voice.** The [Spotify Developer Policy](https://developer.spotify.com/policy) (section III) doesn't allow apps that control Spotify by voice, and developers have been told this includes personal projects. Spotify could disable your developer app. Typing requests works the same way without the voice part.
- **Node.js 18 or newer** ([nodejs.org](https://nodejs.org)). There is nothing else to install.

## Run it

```bash
npm start
```

Open http://127.0.0.1:8888 in Chrome or Edge. The page walks you through connecting Spotify once.
Firefox can't do speech recognition, but typing works there.

## Host it on GitHub Pages

The page is plain files in `docs/`, so it needs no server. In the repository, open Settings, then Pages,
choose "Deploy from a branch", and pick `main` and `/docs`.

Open the published page and add the redirect URI it shows you to your Spotify app. It differs from the
one used on your own computer, and you can register both. Everyone who uses the page enters their own Client ID,
so no keys are stored in this repository.

## Things to say

| Say | What happens |
| --- | --- |
| play Taylor Swift | Plays the artist |
| play Moonlight Sonata 1st movement | Finds that movement, then carries on through the album |
| play Hello by Lionel Richie | Plays that version |
| play the album Rumours | Plays the album |
| play some jazz | Finds a playlist |
| play my workout playlist, play my liked songs | Plays your own music |
| shuffle Taylor Swift | Plays shuffled |
| not that one | Tries the next match |
| queue Bohemian Rhapsody | Adds it to the queue |
| pause, resume, next, go back, start over | |
| turn it up, volume 40 | |
| skip ahead 30 seconds, repeat this song, what's playing | |

Press the record, or the space bar, to talk.

## Privacy

Your Spotify login stays in your browser. There is no server that sees it.
Speech is turned into text by your browser, and Chrome and Edge do that using an online service.

## Files

- `server.js` serves the page
- `docs/commands.js` works out what you asked for
- `docs/match.js` picks the best search result
- `docs/spotify.js` handles login and Spotify requests
- `docs/app.js` ties the page together

Run the tests with `npm test`.

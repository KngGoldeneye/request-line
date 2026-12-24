# Request Line

A music assistant with a name you choose. Say "Bob, play Taylor Swift", or type it.

## Before you start

- **Spotify Free, Spotify Premium or YouTube.** You choose when you start, and can change it in Settings.
  - **Premium:** it starts songs by itself, and can pause, skip and change the volume. The Spotify account that owns your developer app needs Premium.
  - **YouTube:** if this copy of the app has a YouTube key (see below), it plays songs by itself, with full voice control.
    Without one, it opens a YouTube search and you pick a video there. People using the page never need their own key.
  - **Spotify Free:** it opens your request on Spotify's site and you press play there. Spotify doesn't let other apps control playback on free accounts. No developer app or login is needed. Allow pop-ups for the page so the tab can open.
- **Spotify's rules on voice.** The [Spotify Developer Policy](https://developer.spotify.com/policy) (section III) doesn't allow apps that control Spotify by voice, and developers have been told this includes personal projects. Spotify could disable your developer app. Typing requests works the same way without the voice part.
- **Node.js 18 or newer** ([nodejs.org](https://nodejs.org)). There is nothing else to install.

## Run it

```bash
npm start
```

Open http://127.0.0.1:8888 in Chrome or Edge. The page asks for your plan and a name for your assistant.
Firefox can't do speech recognition, but typing works there.

## Host it on GitHub Pages

The page is plain files in `docs/`, so it needs no server. In the repository, open Settings, then Pages,
choose "Deploy from a branch", and pick `main` and `/docs`.

Open the published page and add the redirect URI it shows you to your Spotify app. It differs from the
one used on your own computer, and you can register both. Everyone who uses the page enters their own Client ID,
so no keys are stored in this repository.

## Let YouTube play by itself

One key covers everyone who uses the page. An adult should make it, with their own Google account.

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Search for **YouTube Data API v3** and click **Enable**.
3. Go to **APIs & Services**, then **Credentials**, then **Create credentials**, then **API key**.
4. Restrict the key before using it:
   - Under application restrictions choose **Websites**, and add your page's address without the repository name, like `https://yourname.github.io/*`.
     To use it on your own computer too, add `http://127.0.0.1:8888/*`.
   - Under API restrictions choose **YouTube Data API v3** only.
5. Paste the key between the quotes in `docs/config.js` and commit.

The key is visible to anyone, which is why the restrictions matter. GitHub or Google may send a warning about it.
Google allows about 100 searches a day for the key, shared by everyone. Repeated requests are remembered for a week and don't count.
Searches use YouTube's strict safe search and its music category. That filters a lot, but not everything.

## Things to say

Start with the name you chose, like "Bob, pause". You can also say just the name, wait for "Yes?", then ask.
On Spotify Free, and YouTube without a key, only the "play" requests work.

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

Press the record, or the space bar, to turn listening on or off. It listens while the page is open, and is off each time you load the page.

## Privacy

Your Spotify login stays in your browser. There is no server that sees it.
While listening is on, the microphone stays open. Your browser turns speech into text, and Chrome and Edge usually send the audio
to an online service to do that, including things said before the name. The page itself ignores and doesn't save anything that isn't a request.
Turn listening off when you aren't using it, and tell people nearby that it's on.

## Files

- `server.js` serves the page
- `docs/commands.js` works out what you asked for
- `docs/match.js` picks the best search result
- `docs/spotify.js` handles login and Spotify requests
- `docs/listen.js` keeps the microphone open and waits for the name
- `docs/free.js` makes the Spotify Free and YouTube links
- `docs/youtube.js` searches YouTube and controls its player
- `docs/config.js` holds the YouTube key
- `docs/app.js` ties the page together

Run the tests with `npm test`.

// Turns a sentence into a command. No network, no AI: just patterns.

const NUMBERS = { zero: 0, ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, 'a hundred': 100, 'one hundred': 100, half: 50, max: 100, maximum: 100, full: 100 };

function toNumber(s) {
  if (/^\d+$/.test(s)) return Number(s);
  return NUMBERS[s];
}

const LEAD = /^(?:(?:hey|hi|ok|okay|um|uh|so|please|spotify|dj|now|can you|could you|would you|will you|i want you to|i'd like you to)[\s,]+)+/;
const PLAY = /^(?:play|put on|start playing|listen to|i want to (?:hear|listen to)|i wanna (?:hear|listen to)|i'd like to (?:hear|listen to)|let's (?:hear|listen to)|let me hear|throw on)(?:\s+(?:me|us))?(?:\s+|$)/;

export function parseCommand(input) {
  const raw = input.trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  let t = raw.toLowerCase().replace(LEAD, '').replace(/[\s,]+(?:please|thanks|thank you)$/, '').trim();
  if (!t) return { type: 'none' };

  const is = (re) => re.test(t);
  if (is(/^(?:pause|stop|shush|be quiet|hold on)(?: (?:it|this|that|playing|the (?:music|song)|music))?$/)) return { type: 'pause' };
  if (is(/^(?:play|resume|continue|unpause|keep (?:playing|going)|carry on)(?: (?:it|playing|the music|music))?$/)) return { type: 'resume' };
  if (is(/^(?:(?:play|go to) )?(?:the )?(?:next|skip)(?: (?:it|this|that|one|song|track|this (?:song|track|one)|the (?:song|track)))?$/)) return { type: 'next' };
  if (is(/^(?:(?:play|go to|go back to) )?(?:the )?(?:previous|last)(?: (?:one|song|track))$|^(?:previous|go back|back)$/)) return { type: 'previous' };
  if (is(/^(?:restart|start (?:it |this )?over|start again|from the (?:top|beginning)|play (?:it|that|this) again|replay)(?: (?:it|this|that|the song|this song))?$/)) return { type: 'restart' };
  if (is(/^(?:no[, ]+)?(?:not (?:that|this)(?: one| song)?|wrong (?:one|song)|(?:play )?(?:something else|(?:a |the )?(?:different|other) (?:one|version)|another (?:one|version))|try again)$/)) return { type: 'alternative' };
  if (is(/^(?:what(?:'s| is)(?: this| that)?(?: (?:song|track))?(?: (?:is )?(?:this|that|playing|on))?(?: right)?(?: now)?|who(?:'s| is) (?:this|singing|playing)(?: by)?|what (?:song|track) is (?:this|that|playing|on))$/)) return { type: 'whatsPlaying' };

  if (is(/^(?:mute|silence)(?: it)?$/)) return { type: 'volume', to: 0 };
  let m = t.match(/^(?:(?:turn|set|put) )?(?:the |it )?(?:volume )?(?:up |down )?(?:to |at )(\w+(?: hundred)?)(?: ?%| percent)?$/)
    || t.match(/^(?:the )?volume (\w+(?: hundred)?)(?: ?%| percent)?$/);
  if (m && toNumber(m[1]) !== undefined) return { type: 'volume', to: Math.min(100, toNumber(m[1])) };
  if (is(/^(?:(?:turn|crank) (?:it|the (?:volume|music)|this) up|turn up(?: (?:it|the (?:volume|music)))?|(?:the )?volume up|louder|make it louder)(?: a (?:bit|little))?$/)) return { type: 'volume', by: 15 };
  if (is(/^(?:turn (?:it|the (?:volume|music)|this) down|turn down(?: (?:it|the (?:volume|music)))?|(?:the )?volume down|quieter|softer|make it (?:quieter|softer))(?: a (?:bit|little))?$/)) return { type: 'volume', by: -15 };

  if (is(/^(?:turn )?(?:shuffle off|off shuffle|stop shuffling|don't shuffle|unshuffle)$|^turn off shuffle$/)) return { type: 'shuffle', on: false };
  if (is(/^(?:turn )?(?:on )?shuffle(?: on| this| it)?$/)) return { type: 'shuffle', on: true };
  if (is(/^(?:repeat|loop)(?: (?:this|it|that|on|this song|the song))?$|^turn on repeat$/)) return { type: 'repeat', mode: 'track' };
  if (is(/^(?:stop repeating|stop looping|turn off repeat|(?:turn )?repeat off)$/)) return { type: 'repeat', mode: 'off' };

  m = t.match(/^(?:skip|go|jump|fast|seek)?\s?(ahead|forward|back|backwards?|rewind) (\d+) ?(seconds?|secs?|s|minutes?|mins?)$/);
  if (m) return { type: 'seek', by: (/^(?:b|r)/.test(m[1]) ? -1 : 1) * Number(m[2]) * (/^m/.test(m[3]) ? 60 : 1) };

  m = t.match(/^(?:queue(?: up)?|add) (.+?)(?: to (?:the |my )?queue)?$/) || t.match(/^play (.+) next$/);
  if (m) return { type: 'queue', request: parseRequest(m[1]) };

  // Everything else is a request for music, with or without the word "play".
  // "explicit" means it was clearly an order, not just some words.
  const explicit = /^shuffle /.test(t) || PLAY.test(t);
  let shuffle = false;
  let r = t;
  if (/^shuffle /.test(r)) { shuffle = true; r = r.slice(8); } else r = r.replace(PLAY, '');
  const s = r.replace(/ (?:on|with) shuffle$/, '');
  if (s !== r) { shuffle = true; r = s; }
  r = r.replace(/ on spotify$/, '').trim();
  if (!r || /^(?:something|anything|some music|music)$/.test(r)) return { type: 'play', explicit, shuffle: true, request: { kind: 'liked', query: '' } };
  return { type: 'play', explicit, shuffle, request: parseRequest(r) };
}

// Names that speech recognition mixes up.
const SOUNDS_LIKE = [['bob', 'bobb', 'bop'], ['john', 'jon'], ['sara', 'sarah'], ['max', 'macs'], ['kate', 'cate'], ['alan', 'allen', 'allan'], ['steven', 'stephen']];
const bare = (w) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const isName = (word, name) => word === name || SOUNDS_LIKE.some((g) => g.includes(word) && g.includes(name));

// Looks for the assistant's name in what was heard.
//   "Bob, play Queen" -> { command: "play Queen" }
//   "hey Bob"         -> { command: "" }   (waiting for the request)
//   "Bob is outside"  -> null              (just talking about a Bob)
export function findWake(text, name) {
  const words = text.trim().split(/\s+/);
  const wanted = bare(name);
  for (let i = 0; i < words.length; i++) {
    if (!isName(bare(words[i]), wanted)) continue;
    const command = words.slice(i + 1).join(' ');
    const first = words.slice(0, i).every((w) => ['hey', 'hi', 'ok', 'okay', 'yo', 'um', 'uh', 'so'].includes(bare(w)));
    if (!command) { if (first) return { command: '' }; continue; }
    const c = parseCommand(command);
    if (c.type === 'play' ? c.explicit : c.type !== 'none') return { command };
  }
  return null;
}

// What sort of thing is being asked for: an artist, an album, a playlist, or unknown?
export function parseRequest(text) {
  const t = text.trim();
  let m;
  if (/^(?:my )?(?:liked|saved|favou?rite) (?:songs|tracks|music)$/.test(t) || /^my (?:library|music|songs|likes|favou?rites)$/.test(t)) return { kind: 'liked', query: '' };
  if ((m = t.match(/^my (.+?) playlist$/)) || (m = t.match(/^my playlist (?:called |named )?(.+)$/))) return { kind: 'playlist', mine: true, query: m[1] };
  if ((m = t.match(/^(?:the |a )?playlist (?:called |named )?(.+)$/)) || (m = t.match(/^(?:the |a |an )?(.+?) playlist$/))) return { kind: 'playlist', query: m[1] };
  if ((m = t.match(/^(?:the )?album (?:called |named )?(.+)$/)) || (m = t.match(/^(?:the )?(.+?) album((?: by .+)?)$/))) return { kind: 'album', query: m[1] + (m[2] || '') };
  if ((m = t.match(/^(?:the )?(?:artist|band|singer) (.+)$/))) return { kind: 'artist', query: m[1] };
  if ((m = t.match(/^(?:some |a few |all the |the )?(?:songs?|tracks|music|stuff|something|anything) (?:by|from) (.+)$/))) return { kind: 'artist', query: m[1] };
  if ((m = t.match(/^(?:the )?(?:song|track|piece) (?:called |named )?(.+)$/))) return { kind: 'track', query: m[1] };
  if ((m = t.match(/^(?:some )?(.+?)(?:'s?)? (?:songs|music|tracks)$/))) return { kind: 'vibe', query: m[1] };
  if ((m = t.match(/^some (.+)$/))) return { kind: 'vibe', query: m[1] };
  return { kind: 'any', query: t };
}

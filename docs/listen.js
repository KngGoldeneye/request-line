// Keeps the microphone open and waits to hear the assistant's name.
import { findWake } from './commands.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const WAIT = 8000; // how long to wait for a request after hearing just the name

export const canListen = Boolean(Recognition);

// on: { state(on, awake), heard(text), command(text), error(code) }
export function createListener(getName, on) {
  let wanted = false;    // the person has listening switched on
  let paused = false;    // held back while the assistant talks
  let rec = null;
  let awake = false;     // the name was heard, so the next words are for us
  let timer = null;
  let retry = null;
  let quickEnds = 0;

  const report = () => on.state(wanted, awake);
  function wake(yes) {
    clearTimeout(timer);
    if (yes) timer = setTimeout(() => wake(false), WAIT);
    if (awake !== yes) { awake = yes; report(); }
  }

  function start() {
    clearTimeout(retry);
    if (!wanted || paused || rec) return;
    const r = new Recognition();
    const began = Date.now();
    let prompted = awake; // the name came in an earlier phrase
    rec = r;
    r.lang = navigator.language || 'en-US';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 3;
    r.onresult = (e) => {
      if (rec !== r) return;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const guesses = [...e.results[i]].map((a) => a.transcript.trim()).filter(Boolean);
        if (!guesses.length) continue;
        const hit = guesses.map((g) => findWake(g, getName())).find(Boolean);
        if (!e.results[i].isFinal) {
          // Nothing is shown until the name is heard.
          if (hit || prompted) { wake(true); on.heard(hit ? hit.command : guesses[0]); }
        } else if (hit?.command || (prompted && !hit)) {
          prompted = false;
          wake(false);
          on.command(hit?.command || guesses[0]);
        } else if (hit) { prompted = true; wake(true); on.heard(''); } else wake(false);
      }
    };
    // If the wait runs out, go back to needing the name.
    const expire = setInterval(() => { if (!awake) prompted = false; }, 250);
    r.onerror = (e) => {
      if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error)) { stop(); on.error(e.error); }
      else if (e.error === 'network' && quickEnds >= 3) { stop(); on.error('network'); }
    };
    r.onend = () => {
      clearInterval(expire);
      if (rec !== r) return;
      rec = null;
      // Browsers stop listening every so often. Start again, more slowly if it keeps failing.
      quickEnds = Date.now() - began < 1500 ? quickEnds + 1 : 0;
      if (wanted && !paused) retry = setTimeout(start, Math.min(250 * 2 ** quickEnds, 10_000));
    };
    try { r.start(); } catch { rec = null; stop(); on.error('failed'); }
  }

  function halt() {
    clearTimeout(retry);
    const r = rec;
    rec = null;
    if (r) { r.onend?.(); r.abort(); }
  }
  function stop() { wanted = false; halt(); wake(false); report(); }

  return {
    toggle() { if (wanted) stop(); else { wanted = true; quickEnds = 0; start(); if (wanted) report(); } },
    stop,
    pause() { paused = true; halt(); },
    resume() { paused = false; start(); },
  };
}

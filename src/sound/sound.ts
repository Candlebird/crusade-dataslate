import { useSyncExternalStore } from 'react';

/**
 * Sound for every minigame. A game calls `play('gun')`; this picks a recording, blends a busy fight down to a few
 * voices, and does nothing at all while sound is off, the page is hidden or the browser has no audio.
 */
const FILES = import.meta.glob<string>('./clips/*.mp3', { eager: true, query: '?url', import: 'default' });

/**
 * How loud each sound is, the shortest gap between two of it (ms), and how many may ring at once.
 * Recordings named gun1, gun2… are takes of one sound: `play` picks one.
 */
export const SOUNDS = {
  gun: { vol: 0.4, gap: 55, max: 5 },
  cannon: { vol: 0.55, gap: 90, max: 3 },
  laser: { vol: 0.35, gap: 70, max: 4 },
  melee: { vol: 0.45, gap: 70, max: 4 },
  swing: { vol: 0.3, gap: 80, max: 3 },
  boom: { vol: 0.55, gap: 110, max: 4 },
  bigboom: { vol: 0.8, gap: 250, max: 2 },
  hurt: { vol: 0.6, gap: 220, max: 2 },
  heal: { vol: 0.35, gap: 400, max: 2 },
  level: { vol: 0.5, gap: 500, max: 1 },
  pick: { vol: 0.5, gap: 60, max: 2 },
  boss: { vol: 0.8, gap: 2000, max: 1 },
  roar: { vol: 0.65, gap: 1200, max: 1 },
  fall: { vol: 0.5, gap: 200, max: 2 },
  win: { vol: 0.75, gap: 1000, max: 1 },
  goodend: { vol: 0.65, gap: 1000, max: 1 },
  lose: { vol: 0.7, gap: 1000, max: 1 },
  launch: { vol: 0.7, gap: 90, max: 3 },
  whistle: { vol: 0.35, gap: 250, max: 2 },
  splash: { vol: 0.5, gap: 150, max: 2 },
  build: { vol: 0.5, gap: 60, max: 2 },
  merge: { vol: 0.6, gap: 150, max: 2 },
  wave: { vol: 0.6, gap: 800, max: 1 },
  leak: { vol: 0.6, gap: 350, max: 2 },
  capture: { vol: 0.6, gap: 400, max: 2 },
  march: { vol: 0.55, gap: 250, max: 2 },
  coin: { vol: 0.45, gap: 80, max: 2 },
  ricochet: { vol: 0.3, gap: 140, max: 2 },
  spell: { vol: 0.45, gap: 200, max: 2 },
  ward: { vol: 0.4, gap: 250, max: 2 },
  click: { vol: 0.35, gap: 60, max: 2 },
} as const;
export type SoundName = keyof typeof SOUNDS;

/** The recordings behind each sound. */
export const TAKES = Object.fromEntries(Object.keys(SOUNDS).map((name) => [name,
  Object.entries(FILES).filter(([path]) => path.replace(/^.*\/|\d*\.mp3$/g, '') === name).map(([, url]) => url),
])) as Record<SoundName, string[]>;

/** Everything at once. Past this the ear hears only noise. */
export const MAX_VOICES = 20;

/** Decides which sounds may start, so a hundred shots in one second stay a fight and not a wall of noise. */
export class Mixer {
  private starts = new Map<SoundName, number[]>();
  private live: { name: SoundName; from: number; until: number }[] = [];
  /**
   * Loudness for this sound starting at `at` (ms), or 0 if it has to be skipped. Tell it the length with `started`.
   * `now` is the clock when `at` is still to come: one planned for later must not silence what sounds before it.
   */
  admit(name: SoundName, at: number, now = at): number {
    const { vol, gap, max } = SOUNDS[name];
    this.live = this.live.filter((v) => v.until > now);
    const starts = (this.starts.get(name) ?? []).filter((s) => s > now - gap);
    this.starts.set(name, starts);
    if (starts.some((s) => Math.abs(s - at) < gap)) return 0;
    const ringing = this.live.filter((v) => v.from <= at && v.until > at);
    const same = ringing.filter((v) => v.name === name).length;
    if (same >= max || ringing.length >= MAX_VOICES) return 0;
    starts.push(at);
    // The more of it is already ringing, the quieter the next one.
    return vol / Math.sqrt(1 + same * 0.5);
  }
  started(name: SoundName, until: number, from = -Infinity) {
    const voice = { name, from, until };
    this.live.push(voice);
    return voice;
  }
}

/* ---------- volume and mute, kept on this device ---------- */

export interface SoundPrefs { volume: number; muted: boolean }
const KEY = 'opr-sound';
const DEFAULTS: SoundPrefs = { volume: 0.6, muted: false };

export function readPrefs(raw: string | null): SoundPrefs {
  try {
    const p = JSON.parse(raw ?? '') as Partial<SoundPrefs> | null;
    const volume = typeof p?.volume === 'number' && Number.isFinite(p.volume) ? Math.min(1, Math.max(0, p.volume)) : DEFAULTS.volume;
    return { volume, muted: p?.muted === true };
  } catch { return DEFAULTS; }
}

let prefs: SoundPrefs = (() => { try { return readPrefs(localStorage.getItem(KEY)); } catch { return DEFAULTS; } })();
const listeners = new Set<() => void>();

export const getSound = () => prefs;
export function setSound(next: Partial<SoundPrefs>) {
  prefs = { ...prefs, ...next };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private window: it lasts until the page closes */ }
  if (master && ctx) master.gain.setTargetAtTime(loudness(), ctx.currentTime, 0.02);
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useSound = () => useSyncExternalStore(subscribe, getSound, getSound);
/** Squared, because that is how a slider sounds even to the ear. */
const loudness = () => (prefs.muted ? 0 : prefs.volume ** 2);

/* ---------- the player ---------- */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
const mixer = new Mixer();
const buffers = new Map<string, AudioBuffer>();
let loading = false;

function context(): AudioContext | null {
  if (ctx || typeof window === 'undefined' || typeof AudioContext === 'undefined') return ctx;
  try {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = loudness();
    // Catches the peaks when many sounds land together.
    const squash = ctx.createDynamicsCompressor();
    squash.threshold.value = -14;
    squash.ratio.value = 6;
    squash.attack.value = 0.003;
    squash.release.value = 0.2;
    master.connect(squash).connect(ctx.destination);
  } catch { ctx = null; }
  return ctx;
}

/** Browsers keep a page silent until it is tapped, and phones go silent again after a call or a locked screen. */
const wake = () => { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => { /* the next tap tries again */ }); };

/** Fetch every recording. Called when a game opens, so nobody who only reads army lists downloads them. */
export function warm() {
  const c = context();
  if (!c || loading) return;
  loading = true;
  for (const type of ['pointerdown', 'pointerup', 'keydown']) window.addEventListener(type, wake, { capture: true, passive: true });
  wake();
  for (const url of Object.values(TAKES).flat()) {
    if (buffers.has(url)) continue;
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => c.decodeAudioData(data))
      .then((b) => { buffers.set(url, b); })
      .catch(() => { loading = false; /* offline: this one stays silent, and the next game opened tries again */ });
  }
}

/** Play a sound. `vol` scales it, `rate` shifts its pitch, `delay` is in ms. Safe to call as often as a game likes.
 * Returns a way to cut it short, or nothing if it didn't sound. */
export function play(name: SoundName, { vol = 1, rate = 1, delay = 0 }: { vol?: number; rate?: number; delay?: number } = {}): (() => void) | undefined {
  if (!ctx || !master || ctx.state !== 'running' || document.hidden || loudness() === 0) return;
  const takes = TAKES[name].map((u) => buffers.get(u)).filter((b): b is AudioBuffer => !!b);
  if (!takes.length) return;
  const now = ctx.currentTime * 1000;
  const at = now + delay;
  const gain = mixer.admit(name, at, now) * vol;
  if (gain <= 0) return;
  const src = ctx.createBufferSource();
  src.buffer = takes[Math.floor(Math.random() * takes.length)];
  // A little off pitch each time, so a burst doesn't sound like a machine repeating itself.
  src.playbackRate.value = rate * (0.94 + Math.random() * 0.12);
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(g).connect(master);
  src.onended = () => g.disconnect();
  src.start(at / 1000);
  const voice = mixer.started(name, at + (src.buffer.duration * 1000) / src.playbackRate.value, at);
  const c = ctx;
  return () => {
    g.gain.setTargetAtTime(0, c.currentTime, 0.02); // a quick fade: a dead stop clicks
    src.stop(c.currentTime + 0.1);
    voice.until = Math.min(voice.until, c.currentTime * 1000);
  };
}

/** The objects in `list` not met before. Games keep effects in a list for a while; each should sound once. */
export function unheard<T extends object>(list: readonly T[], heard: WeakSet<object>): T[] {
  return list.filter((x) => !heard.has(x) && !!heard.add(x));
}

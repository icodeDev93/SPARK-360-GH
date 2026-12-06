// A short two-note chime for new alerts, made with the Web Audio API (no sound file).
//
// Browsers only let a page play sound after the person has interacted with it, so the audio is
// unlocked on the first click or key press. Until then playChime() does nothing.
// Shared by the app and the admin console.

const SOUND_KEY = 'geostella.alert-sound';
/** At most one chime this often, so a burst of alerts doesn't ring repeatedly. */
const MIN_GAP_MS = 2_000;

let context: AudioContext | null = null;
let lastPlayed = 0;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  context ??= new Context();
  return context;
}

/** Resumes the audio on the person's first interaction, so later chimes can play. Returns a cleanup. */
export function unlockChimeOnInteraction() {
  if (typeof window === 'undefined') return () => {};
  const unlock = () => {
    const ctx = audio();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}

export function soundEnabled() {
  try {
    return window.localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundEnabled(on: boolean) {
  try {
    window.localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // Remembering the choice is only a convenience.
  }
}

/** Plays the chime, unless sound is off, the audio isn't unlocked yet, or it just played. */
export function playChime({ force = false }: { force?: boolean } = {}) {
  if (!force && !soundEnabled()) return;
  const now = Date.now();
  if (!force && now - lastPlayed < MIN_GAP_MS) return;
  const ctx = audio();
  if (!ctx) return;
  if (ctx.state === 'suspended' && force) void ctx.resume();
  if (ctx.state !== 'running' && !force) return;
  lastPlayed = now;

  const start = ctx.currentTime + 0.02;
  const master = ctx.createGain();
  master.gain.value = 0.22;
  master.connect(ctx.destination);

  // Two soft bell tones a fourth apart (D6 then G6), each with a quick attack and a gentle fade.
  [
    { frequency: 1174.7, at: 0, length: 0.34 },
    { frequency: 1568, at: 0.14, length: 0.55 },
  ].forEach(({ frequency, at, length }) => {
    const tone = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const envelope = ctx.createGain();
    const overtoneGain = ctx.createGain();
    tone.type = 'sine';
    overtone.type = 'sine';
    tone.frequency.value = frequency;
    overtone.frequency.value = frequency * 2;
    overtoneGain.gain.value = 0.18;
    tone.connect(envelope);
    overtone.connect(overtoneGain).connect(envelope);
    envelope.connect(master);
    const t = start + at;
    envelope.gain.setValueAtTime(0.0001, t);
    envelope.gain.exponentialRampToValueAtTime(1, t + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + length);
    tone.start(t);
    overtone.start(t);
    tone.stop(t + length + 0.05);
    overtone.stop(t + length + 0.05);
  });
}

// ------------------------------------------------------------------ desktop alerts

const DESKTOP_KEY = 'geostella.desktop-alerts';

export const desktopAlertsSupported = () => typeof window !== 'undefined' && 'Notification' in window;

/** Desktop alerts are on when the person turned them on here and the browser allows them. */
export function desktopAlertsOn() {
  if (!desktopAlertsSupported() || Notification.permission !== 'granted') return false;
  try {
    return window.localStorage.getItem(DESKTOP_KEY) === 'on';
  } catch {
    return false;
  }
}

/** Turns desktop alerts on (asking the browser if needed) or off. Resolves to whether they're on. */
export async function setDesktopAlerts(on: boolean): Promise<boolean> {
  if (!desktopAlertsSupported()) return false;
  if (on && Notification.permission === 'default') await Notification.requestPermission();
  const enabled = on && Notification.permission === 'granted';
  try {
    window.localStorage.setItem(DESKTOP_KEY, enabled ? 'on' : 'off');
  } catch {
    // Only a convenience.
  }
  return enabled;
}

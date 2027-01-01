// The sound of a finished timer and of the doorbell, made by the browser itself: no sound file. A browser only plays
// after a touch, so the tap that starts a timer, or any touch on a device that rings aloud, opens the way.
// A device on silent stays silent.
let audio = null;
const LATE_MS = 1000; // sound that could not start within this is no news any more

export function openSound() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  try {
    audio = audio || new Audio();
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch (err) {
    audio = null; // no sound on this device: the screen still says it
  }
}

/** Notes as [starts at, pitch, lasts, loudness], in seconds and Hz. */
function play(notes) {
  for (const [at, pitch, lasts, loud] of notes) {
    const start = audio.currentTime + 0.02 + at;
    const [note, volume] = [audio.createOscillator(), audio.createGain()];
    note.frequency.value = pitch;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(loud, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + lasts);
    note.connect(volume);
    volume.connect(audio.destination);
    note.start(start);
    note.stop(start + lasts + 0.02);
  }
}

/** False when this device cannot play now: then it plays as soon as it can, unless that is too late. */
function sound(notes) {
  if (!audio) return false;
  if (audio.state === 'running') {
    play(notes);
    return true;
  }
  const asked = Date.now();
  audio.resume().then(() => { if (Date.now() - asked < LATE_MS) play(notes); }, () => {});
  return false;
}

/** A timer is ready: three short notes. */
export const chime = () => sound([[0, 880, 0.2, 0.4], [0.22, 1175, 0.2, 0.4], [0.44, 880, 0.2, 0.4]]);

/** Somebody rings: ding, dong. The quiet notes an octave higher make it a bell. */
export const dingDong = () => sound([[0, 659, 1.2, 0.5], [0, 1319, 0.5, 0.12], [0.6, 523, 1.6, 0.5], [0.6, 1047, 0.6, 0.12]]);

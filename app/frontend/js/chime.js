// The sound of a finished timer, made by the browser itself: no sound file. A browser only plays after a tap, so the
// tap that starts a timer opens the way. A device on silent stays silent.
let audio = null;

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

/** Three short notes. False when this device cannot play now. */
export function chime() {
  if (!audio) return false;
  if (audio.state !== 'running') {
    audio.resume().catch(() => {});
    return false;
  }
  for (const [at, pitch] of [[0, 880], [0.22, 1175], [0.44, 880]]) {
    const start = audio.currentTime + 0.02 + at;
    const [note, volume] = [audio.createOscillator(), audio.createGain()];
    note.frequency.value = pitch;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.4, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
    note.connect(volume);
    volume.connect(audio.destination);
    note.start(start);
    note.stop(start + 0.22);
  }
  return true;
}

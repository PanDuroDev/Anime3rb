/*
 * A room around the music. A copy of the song's sound goes into it and comes
 * back as a light echo, which rings on for a moment after a pause. The song
 * itself never passes through here: where its sound may not be copied (a
 * station without CORS, or a webview without captureStream) it plays as ever,
 * only without the room.
 */

/** How long the room takes to fall silent, for its low and its high notes. */
const LOW_DECAY_S = 2.3;
const HIGH_DECAY_S = 0.8;
const ROOM_S = 2.6;
/** Below this the sound is warm; above it walls soak it up sooner. */
const SPLIT_HZ = 1600;
/** The first walls, in seconds and strength, a little apart for each ear. */
const WALLS: readonly [number, number, number][] = [
  [0.011, 0.014, 0.5], [0.019, 0.023, 0.42], [0.031, 0.027, 0.34], [0.043, 0.047, 0.26],
];
/** How much of the song the room hears while it plays, and as it stops. */
const PLAYING = 0.32;
const LEAVING = 0.85;
const IDLE_AFTER_MS = 3500;

let context: AudioContext | null = null;
let room: ConvolverNode | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

/** Fills one ear's response: first walls, then noise dying away in two bands. */
export function roomResponse(sampleRate: number, ear: 0 | 1, random: () => number = Math.random): Float32Array {
  const samples = new Float32Array(Math.floor(ROOM_S * sampleRate));
  const smoothing = 1 - Math.exp((-2 * Math.PI * SPLIT_HZ) / sampleRate);
  // Falls by 60 dB in the given time.
  const fall = (seconds: number) => Math.exp(-6.9078 / (seconds * sampleRate));
  const lowFall = fall(LOW_DECAY_S);
  const highFall = fall(HIGH_DECAY_S);
  const build = 0.03 * sampleRate;
  let low = 0;
  let lowLevel = 1;
  let highLevel = 0.5;
  for (let at = 0; at < samples.length; at += 1) {
    const noise = random() * 2 - 1;
    low += smoothing * (noise - low);
    // The last stretch closes fully, so the end can't click.
    const close = Math.min(1, (samples.length - at) / (0.1 * sampleRate));
    samples[at] = (low * 2.2 * lowLevel + (noise - low) * highLevel) * 0.3 * Math.min(1, at / build) * close;
    lowLevel *= lowFall;
    highLevel *= highFall;
  }
  for (const [left, right, strength] of WALLS) samples[Math.floor((ear ? right : left) * sampleRate)] += strength;
  return samples;
}

function openRoom(): { context: AudioContext; room: ConvolverNode } | null {
  if (typeof AudioContext === "undefined") return null;
  if (!context) {
    context = new AudioContext();
    room = context.createConvolver();
    const response = context.createBuffer(2, Math.floor(ROOM_S * context.sampleRate), context.sampleRate);
    response.getChannelData(0).set(roomResponse(context.sampleRate, 0));
    response.getChannelData(1).set(roomResponse(context.sampleRate, 1));
    room.buffer = response;
    // Bass would turn the tail to mud.
    const thin = context.createBiquadFilter();
    thin.type = "highpass";
    thin.frequency.value = 170;
    room.connect(thin).connect(context.destination);
  }
  return { context, room: room! };
}

export type Ring = {
  /** Follows the song's volume; 0 lets nothing more in. */
  setLevel: (level: number) => void;
  /** The song is being put down: the room answers more clearly. */
  swell: () => void;
  /** Stops listening. What the room has heard still rings out. */
  close: () => void;
};

/**
 * Puts the element's sound in the room as well, at `level`, its volume. The
 * element itself plays on as it was.
 */
export function openRing(media: HTMLMediaElement, level: number): Ring | null {
  const capture = (media as HTMLMediaElement & { captureStream?: () => MediaStream }).captureStream;
  if (!capture) return null;
  try {
    const open = openRoom();
    if (!open) return null;
    const stream = capture.call(media);
    if (!stream.getAudioTracks().length) return null;
    clearTimeout(idleTimer);
    void open.context.resume().catch(() => undefined);
    const heard = open.context.createMediaStreamSource(stream);
    const send = open.context.createGain();
    send.gain.value = 0;
    heard.connect(send).connect(open.room);
    let amount = PLAYING;
    let closed = false;
    const move = (seconds: number) => {
      if (!closed) send.gain.setTargetAtTime(level * amount, open.context.currentTime, seconds);
    };
    move(0.15);
    return {
      setLevel(value) {
        level = value;
        move(0.03);
      },
      swell() {
        amount = LEAVING;
        move(0.05);
      },
      close() {
        if (closed) return;
        send.gain.setTargetAtTime(0, open.context.currentTime, 0.02);
        closed = true;
        setTimeout(() => {
          heard.disconnect();
          send.disconnect();
          for (const track of stream.getTracks()) track.stop();
        }, 150);
        clearTimeout(idleTimer);
        // A resting context costs battery.
        idleTimer = setTimeout(() => void open.context.suspend().catch(() => undefined), IDLE_AFTER_MS);
      },
    };
  } catch {
    // Sound from another site that doesn't allow it.
    return null;
  }
}

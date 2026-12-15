/**
 * The notification chime, shared by the bell and the notifications page. Browsers only allow audio after the user has interacted with the
 * page, so the first pointer/key event unlocks the context; until then a play is simply dropped. Everything is best-effort: a missing
 * AudioContext, a blocked device or a thrown error must never break notifications.
 */
let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioContext ??= new Ctor();
    return audioContext;
  } catch {
    return null;
  }
}

/** Resumes a suspended audio context. Call it from a real user gesture (pointer/key) so later chimes are allowed. */
export function unlockNotificationSound(): void {
  const context = getAudioContext();
  if (context !== null && context.state === "suspended") void context.resume();
}

/** Plays a short two-tone chime when a new notification arrives. */
export function playNotificationSound(): void {
  const context = getAudioContext();
  if (context === null) return;
  if (context.state === "suspended") void context.resume();
  try {
    const start = context.currentTime;
    const tone = (frequency: number, offset: number, duration: number): void => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.09, start + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + duration + 0.02);
    };
    tone(880, 0, 0.18);
    tone(1174.66, 0.12, 0.28);
  } catch {
    // Sound is decoration; a failure here must not stop the notification from showing.
  }
}

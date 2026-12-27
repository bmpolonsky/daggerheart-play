export type AudioIssue = 'blocked' | 'failed';

export function playbackIssue(error: unknown): AudioIssue {
  return error instanceof DOMException && error.name === 'NotAllowedError' ? 'blocked' : 'failed';
}

// Autoplay can leave resume() pending instead of rejecting. Don't flash
// an unlock prompt during a normal asynchronous transition out of pause.
export async function resumeAudio(context: AudioContext, pending: () => void) {
  const timer = setTimeout(() => {
    if (context.state === 'suspended') pending();
  }, 450);
  try {
    await context.resume();
  } finally {
    clearTimeout(timer);
  }
}

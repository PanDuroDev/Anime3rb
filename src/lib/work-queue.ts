/**
 * Runs `step` again and again until it answers false, one at a time: calling
 * the returned function while it is at work changes nothing.
 */
export function oneAtATime(step: () => Promise<boolean>): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      while (await step());
    } finally {
      running = false;
    }
  };
}

export const PROGRESS_CHECKPOINT_INTERVAL_SECONDS = 5;

/**
 * Tracks playback-time checkpoints without assuming that media time is always
 * increasing. Seeking and source changes must reset the baseline.
 */
export class ProgressCheckpoint {
  private lastSavedTime = 0;

  reset(position: number): void {
    this.lastSavedTime = Number.isFinite(position) ? Math.max(0, position) : 0;
  }

  shouldSave(currentTime: number, isSeeking = false): boolean {
    return (
      !isSeeking &&
      Number.isFinite(currentTime) &&
      currentTime - this.lastSavedTime >= PROGRESS_CHECKPOINT_INTERVAL_SECONDS
    );
  }

  markSaved(position: number): void {
    this.reset(position);
  }
}

export const EPISODE_COMPLETION_RATIO: number;
export const EPISODE_COMPLETION_END_SECONDS: number;

export function isEpisodeCompleted(time: number, duration: number, manualWatched?: boolean): boolean;
export function shouldResumeEpisode(time: number, duration: number, manualWatched?: boolean): boolean;

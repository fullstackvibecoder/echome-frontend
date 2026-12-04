/** Stages where the reel is waiting on the agent or done, so nothing needs polling. */
export const TERMINAL_STAGES: readonly string[] = ['draft', 'approved', 'failed'];

export function isTerminalStage(stage: string): boolean {
  return TERMINAL_STAGES.includes(stage);
}

/** The five steps the agent sees, mapped from the backend stage. Intake counts as researching. */
export const REEL_STEPS = [
  { label: 'Researching', stages: ['intake', 'research'] },
  { label: 'Writing', stages: ['script'] },
  { label: 'Filming', stages: ['shots'] },
  { label: 'Checking every frame', stages: ['check'] },
  { label: 'Assembling', stages: ['assemble'] },
] as const;

/** Index of the step in progress, -1 before the first one starts. Finished stages count as past the last. */
export function activeStepIndex(stage: string): number {
  if (stage === 'draft' || stage === 'approved') return REEL_STEPS.length;
  return REEL_STEPS.findIndex((s) => (s.stages as readonly string[]).includes(stage));
}

/** What to expect while Filming. One constant so it can be tuned once we have measured real reels. */
export const FILMING_ESTIMATE = 'Usually 5 to 12 minutes';

/** Past this many minutes in Filming, the estimate gives way to a reassurance. */
export const FILMING_SLOW_AFTER_MIN = 15;

export const RETAKE_NOTE = "Retaking a shot that didn't match your photos";

export const FILMING_SLOW_NOTE = 'Taking longer than usual. Still working.';

/** The expectation line for each step, keyed by step label. */
export const STEP_ESTIMATE: Record<string, string> = {
  Researching: 'Under a minute',
  Writing: 'Under a minute',
  Filming: FILMING_ESTIMATE,
  'Checking every frame': 'About a minute',
  Assembling: 'Under a minute',
};

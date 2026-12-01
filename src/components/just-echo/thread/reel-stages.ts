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

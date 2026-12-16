/**
 * A rejection from a pre-post step (saving a caption edit) that has already told the user
 * what happened, for example with the save path's own toast. The Post now and Schedule
 * handlers stop on it without adding a second message.
 */
export class PostStoppedError extends Error {
  readonly alreadyReported = true;
  constructor(message = 'Post stopped') {
    super(message);
    this.name = 'PostStoppedError';
  }
}

export const postStoppedError = (message?: string) => new PostStoppedError(message);

export const isPostStopped = (e: unknown): boolean => e instanceof PostStoppedError;

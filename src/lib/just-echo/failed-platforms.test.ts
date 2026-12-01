import { describe, it, expect } from 'vitest';
import { partialKitNote } from './failed-platforms';

describe('partialKitNote', () => {
  it('names one platform', () => {
    expect(partialKitNote(['blog'])).toBe("The blog didn't finish. Ask Echo to try it again.");
  });
  it('names several', () => {
    expect(partialKitNote(['blog', 'twitter'])).toBe("The blog and the X post didn't finish. Ask Echo to try them again.");
  });
  it('is null when nothing failed', () => {
    expect(partialKitNote([])).toBeNull();
    expect(partialKitNote(undefined)).toBeNull();
  });
  it('has no dashes or hashtags', () => {
    expect(partialKitNote(['blog', 'linkedin', 'email'])).not.toMatch(/[—–#]/);
  });
});

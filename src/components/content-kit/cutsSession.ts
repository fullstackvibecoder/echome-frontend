/**
 * What the last read in this page session said about the per-cut editor for this user, shared by every
 * cut panel. Until a read says it is on, a failed read says nothing (the user may not have the editor),
 * and the retry line stays hidden.
 */
export const cutsSession = { sawRangeTrim: false };

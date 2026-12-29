// The verified reader works in bounded pages. Evaluation must cover the
// complete authorized set, including a stop or correction on its last page.
// Manual excerpts retain their existing field and request limits.
export const originalPageSize = 40;
export const originalWindow = originalPageSize * 8;

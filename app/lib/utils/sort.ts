/**
 * Sort a fresh array in place and return it. Callers own the copy, so the
 * lint rule that protects a caller's array from mutation stays satisfied
 * without every domain module repeating the same disable comment.
 */
export function sortedBy<T>(
  values: T[],
  compare: (left: T, right: T) => number,
): T[] {
  // oxlint-disable-next-line unicorn/no-array-sort -- the caller passed a copy
  return values.sort(compare);
}

/** Class names joined, without empty parts. The one implementation: `react/model/shared` re-exports it. */
export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

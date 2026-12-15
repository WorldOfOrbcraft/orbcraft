/** The controls of a container that a key can move between, in document order. */
export const focusables = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
  .filter(element => !element.hidden && element.getClientRects().length > 0)

// Bun 1.4.4 x64. Preserve the original golden and pin Linux independently
// (unmodified a131fea1 on Ubuntu 24.04). Never accept either hash indiscriminately.
export function platformDigest(original: string, linux: string) {
  return process.platform === 'linux' ? linux : original
}

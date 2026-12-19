// Types of tools/packs/bundle-notices.mjs (the `./packs/bundle-notices` export, Node only; 0.33).
/** The part of an esbuild metafile the notices read: each output's inputs and the bytes they put in it. */
export interface NoticeMetafile {
  outputs: Record<string, {inputs: Record<string, {bytesInOutput: number}>}>
}
/**
 * Licence notices of the packages whose code reached the bundle (inputs under node_modules with bytes in an output),
 * headed by Orbcraft's own notice, which is not repeated for an installed copy of the package. Copies of one package
 * at one version in several folders give one entry; two versions, or one version with different notices, throw.
 * `root` resolves the metafile's relative paths (default the working directory).
 */
export function bundleNotices(metafile: NoticeMetafile, root?: string): string

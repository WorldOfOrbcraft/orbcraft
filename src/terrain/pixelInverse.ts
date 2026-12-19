// `@dajiaohuang/orbcraft/terrain/fast-inverse` (0.42): the approximate pixel inverse and the hook for a host's own
// rows, in an entry of their own, so the whole `./terrain` entry no longer carries them. `registerFastInverse` and
// the types of frames stay in `./terrain`.
export {fastInverse, registerRowInverse, type RowInverseFactory} from './fastInverse'

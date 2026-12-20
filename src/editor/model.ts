// `./editor/model` (0.49): the edit model of packs and documents. Edits as data (`DocOp`s and groups) with undo, redo,
// grouping, coalescing and a full-precision journal (`./session`); edits of a content pack's regions, lines, points,
// labels, relations and timeline entries, with provenance (`./packEdits`); and topology-keeping region edits checked
// with the partition check of `./content` (`./regionEdits`). An entry of its own: the vector editor (`./editor`) does
// not carry it.
export * from './session'
export * from './packEdits'
export * from './regionEdits'
export {
  PACK_KEYS, DocOpError, applyDocOp, applyDocOps, invertDocOp, invertDocOps, getAt, hasAt, setOp, insertOp, removeOp, moveOp,
  sameDocValue, formatDocPath,
  type DocOp, type DocPath, type DocKey, type KeyRule, type ApplyOptions,
} from '../content/docPath'

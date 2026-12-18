/** The fixed SLW140 archive order, oldest first. The same order indexes the
 * 53-byte records on disk and the viewer's timeline. */
export const shelfYearsBP: readonly number[] = Object.freeze(Array.from({length:53},(_,i)=>(52-i)*500))

/** Choose the younger slice at a midpoint. Fractional ages are retained until comparison. */
export function nearestShelfIndex(yearsBP:number, years:readonly number[]=shelfYearsBP) {
  if (!Number.isFinite(yearsBP) || !years.length) throw RangeError('Expected a finite age and shelf frames')
  let index=0
  for(let i=1;i<years.length;++i) {
    const gap=Math.abs(years[i]-yearsBP), best=Math.abs(years[index]-yearsBP)
    if (gap<best || (gap===best && years[i]<years[index])) index=i
  }
  return index
}

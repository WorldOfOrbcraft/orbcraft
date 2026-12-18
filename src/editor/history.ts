interface EditAction<T> {apply(value: T): T; reverse(value: T): T}
type HistoryEntry<T> = {snapshot: T} | EditAction<T>

export class EditHistory<T> {
  private undoStack: HistoryEntry<T>[] = []
  private redoStack: HistoryEntry<T>[] = []
  constructor(public current: T, private limit = 30) {}
  commit(next: T, action?: EditAction<T>) {
    this.undoStack.push(action ?? {snapshot: this.current})
    if (this.undoStack.length > this.limit) this.undoStack.shift()
    this.redoStack = []
    this.current = next
    return next
  }
  private move(from: HistoryEntry<T>[], to: HistoryEntry<T>[]) {
    const entry = from.pop()
    if (!entry) return this.current
    if ('snapshot' in entry) {
      to.push({snapshot: this.current})
      this.current = entry.snapshot
    } else {
      this.current = entry.apply(this.current)
      to.push({apply: entry.reverse, reverse: entry.apply})
    }
    return this.current
  }
  undo() {return this.move(this.undoStack, this.redoStack)}
  redo() {return this.move(this.redoStack, this.undoStack)}
  get canUndo() {return this.undoStack.length > 0}
  get canRedo() {return this.redoStack.length > 0}
}

export interface SnapshotBufferOptions<T> {
  /** Number of snapshots retained, including the latest. */
  limit: number
  /** Optional second bound in caller-defined units, e.g. bytes or vertices. */
  maxWeight?: number
  weight?: (snapshot:T) => number
  /** Equal consecutive snapshots do not consume a slot. */
  equal?: (a:T,b:T) => boolean
}

/** A position on the tape. `serial` names the newest snapshot appended so far (0 before
 * the first); serials are never reused. `generation` counts `truncate` and `clear` calls,
 * so two marks with different generations straddle a rewind or a reset. */
export interface SnapshotMark {serial: number; generation: number}

export interface SnapshotReviseOptions {
  /** Only snapshots with a serial above this are offered to the update. Default 0, all. */
  after?: number
  /** A revised snapshot equal to the one before it: `merge` (default) drops the newer one,
   * as `append` would have; `keep` leaves both. */
  duplicates?: 'merge' | 'keep'
  /** Revised weights over `maxWeight` in total: `evict` (default) drops the oldest snapshots,
   * as `append` would have; `reject` leaves the tape untouched and returns undefined. */
  overflow?: 'evict' | 'reject'
}

export interface SnapshotRevision {
  /** Snapshots whose value changed, including any later merged or evicted. */
  changed: number
  /** Newer duplicates dropped. */
  merged: number
  /** Oldest snapshots dropped to fit `maxWeight`. */
  evicted: number
}

/** FIFO history for immutable states. Rewind to a retained state and branch with a new append.
 * A single oversize state is rejected without evicting other snapshots.
 * Every snapshot keeps the serial it was appended with, through eviction and revision. */
export function createSnapshotBuffer<T>(options:SnapshotBufferOptions<T>) {
  const {limit, maxWeight=Infinity, weight=()=>1, equal=Object.is}=options
  if(!Number.isSafeInteger(limit)||limit<1||limit>0xffffffff||!(maxWeight>=0))throw new RangeError('Invalid snapshot bounds')
  const values=new Array<T|undefined>(limit), weights=new Array<number>(limit), serials=new Array<number>(limit)
  let first=0,size=0,total=0,serial=0,generation=0
  const index=(i:number)=>(first+i)%limit
  const valid=(i:number)=>Number.isInteger(i)&&i>=0&&i<size
  function at(i:number) {return valid(i)?values[index(i)]:undefined}
  function measure(value:T) {
    const amount=weight(value)
    if(!Number.isFinite(amount)||amount<0)throw new RangeError('Expected a non-negative finite snapshot weight')
    return amount
  }
  function drop(i:number) {
    const key=index(i)
    total-=weights[key]
    values[key]=undefined
    if(--size===0)total=0
  }
  function append(value:T) {
    if(size&&equal(values[index(size-1)]!,value))return false
    const amount=measure(value)
    if(amount>maxWeight)return false
    while(size&&(size===limit||total>maxWeight-amount||!Number.isFinite(total+amount))){
      drop(0);first=(first+1)%limit
    }
    const key=index(size++)
    values[key]=value;weights[key]=amount;serials[key]=++serial;total+=amount
    return true
  }
  /** First position whose serial is above `after`; serials ascend along the tape. */
  function above(after:number) {
    let lo=0,hi=size
    while(lo<hi){const mid=(lo+hi)>>>1;if(serials[index(mid)]>after)hi=mid;else lo=mid+1}
    return lo
  }
  /**
   * Replace snapshots in place. `update` sees each snapshot after `options.after`, oldest
   * first, and returns it unchanged (same reference) to keep it. Nothing on the tape changes
   * until every update and weight has been computed, so a throwing update or weight, or an
   * oversize result, leaves it as it was. A revised snapshot keeps its position and serial.
   * Returns undefined when rejected by bounds; throws what `update` or `weight` throws.
   */
  function revise(update:(value:T,serial:number)=>T,options:SnapshotReviseOptions={}):SnapshotRevision|undefined {
    const {after=0,duplicates='merge',overflow='evict'}=options
    const from=above(after)
    const staged:{at:number,value:T,weight:number}[]=[]
    for(let i=from;i<size;i++){
      const key=index(i),value=values[key]!,next=update(value,serials[key])
      if(Object.is(next,value))continue
      const amount=measure(next)
      if(amount>maxWeight)return
      staged.push({at:i,value:next,weight:amount})
    }
    const result:SnapshotRevision={changed:staged.length,merged:0,evicted:0}
    if(!staged.length)return result
    // Lay out the revised tape. A pair can only have become equal if one side was
    // revised or a merge has just removed what stood between them.
    const ids:number[]=[],kept:T[]=[],amounts:number[]=[]
    let s=0,sum=0,lastRevised=false,gap=false
    for(let i=0;i<size;i++){
      const key=index(i),revised=s<staged.length&&staged[s].at===i
      const value=revised?staged[s].value:values[key]!,amount=revised?staged[s++].weight:weights[key]
      if(duplicates==='merge'&&kept.length&&(revised||lastRevised||gap)&&equal(kept[kept.length-1],value)){result.merged++;gap=true;continue}
      ids.push(serials[key]);kept.push(value);amounts.push(amount);sum+=amount
      lastRevised=revised;gap=false
    }
    let start=0
    // Each kept weight is at most maxWeight, so the newest alone always fits.
    while(sum>maxWeight||!Number.isFinite(sum)){
      if(overflow==='reject')return
      start++;result.evicted++
      sum=Number.isFinite(sum)?sum-amounts[start-1]:amounts.slice(start).reduce((a,b)=>a+b,0)
    }
    // Commit: rewrite the ring from slot 0, O(size) assignments.
    for(let i=0;i<size;i++)values[index(i)]=undefined
    first=0;size=kept.length-start;total=size?sum:0
    for(let i=0;i<size;i++){values[i]=kept[start+i];weights[i]=amounts[start+i];serials[i]=ids[start+i]}
    return result
  }
  return {
    append,at,revise,
    get size(){return size},
    get weight(){return total},
    get latest(){return at(size-1)},
    get generation(){return generation},
    /** Serial of the snapshot at position `i`, or undefined. */
    serialAt(i:number){return valid(i)?serials[index(i)]:undefined},
    /** Position of the snapshot with this serial, or -1 once it is gone. */
    indexOf(target:number){const i=above(target-1);return i<size&&serials[index(i)]===target?i:-1},
    mark():SnapshotMark{return {serial,generation}},
    toArray():T[]{return Array.from({length:size},(_,i)=>values[index(i)]!)},
    truncate(length:number){
      if(!Number.isInteger(length)||length<0||length>size)throw new RangeError('Invalid snapshot length')
      generation++
      while(size>length)drop(size-1)
    },
    clear(){generation++;while(size)drop(size-1)},
  }
}

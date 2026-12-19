import {eisenlohrName} from '../../core/names/eisenlohr'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const eisenlohrChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(eisenlohrName, () => import('../by-id/eisenlohr'), 0.08049925078426787)

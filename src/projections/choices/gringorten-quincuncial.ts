import {gringortenQuincuncialName} from '../../core/names/gringorten-quincuncial'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const gringortenQuincuncialChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(gringortenQuincuncialName, () => import('../by-id/gringorten-quincuncial'))

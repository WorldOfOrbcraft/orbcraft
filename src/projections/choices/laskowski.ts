import {laskowskiName} from '../../core/names/laskowski'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const laskowskiChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(laskowskiName, () => import('../by-id/laskowski'), 0.16144744445361917)

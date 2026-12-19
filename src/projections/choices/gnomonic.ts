import {gnomonicName} from '../../core/names/gnomonic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const gnomonicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(gnomonicName, () => import('../by-id/gnomonic'))

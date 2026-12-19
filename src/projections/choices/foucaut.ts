import {foucautName} from '../../core/names/foucaut'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const foucautChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(foucautName, () => import('../by-id/foucaut'), 0.14104739588339915)

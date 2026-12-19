import {augustName} from '../../core/names/august'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const augustChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(augustName, () => import('../by-id/august'), 0.09374999999885192)

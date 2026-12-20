import {trystanEdwardsName} from '../../core/names/trystan-edwards'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const trystanEdwardsChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(trystanEdwardsName, () => import('../by-id/trystan-edwards'), 0.20034241437204472)

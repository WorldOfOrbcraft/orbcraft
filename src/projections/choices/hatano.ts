import {hatanoName} from '../../core/names/hatano'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const hatanoChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(hatanoName, () => import('../by-id/hatano'), 0.18724138477687247)

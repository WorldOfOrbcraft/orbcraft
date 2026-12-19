import {robinsonName} from '../../core/names/robinson'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const robinsonChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(robinsonName, () => import('../by-id/robinson'), 0.16933894479250192)

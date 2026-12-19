import {behrmannName} from '../../core/names/behrmann'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const behrmannChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(behrmannName, () => import('../by-id/behrmann'), 0.18377629847064292)

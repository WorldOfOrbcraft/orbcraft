import {wagner1Name} from '../../core/names/wagner-1'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const wagner1Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(wagner1Name, () => import('../by-id/wagner-1'), 0.18139740795777523)

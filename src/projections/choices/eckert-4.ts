import {eckert4Name} from '../../core/names/eckert-4'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const eckert4Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(eckert4Name, () => import('../by-id/eckert-4'), 0.18846582683673802)

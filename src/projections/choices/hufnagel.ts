import {hufnagelName} from '../../core/names/hufnagel'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const hufnagelChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(hufnagelName, () => import('../by-id/hufnagel'), 0.18846582683673802)

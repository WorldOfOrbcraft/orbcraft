import {peirceQuincuncialName} from '../../core/names/peirce-quincuncial'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const peirceQuincuncialChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(peirceQuincuncialName, () => import('../by-id/peirce-quincuncial'))

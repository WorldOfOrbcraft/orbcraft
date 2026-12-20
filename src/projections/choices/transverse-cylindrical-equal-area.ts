import {transverseCylindricalEqualAreaName} from '../../core/names/transverse-cylindrical-equal-area'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const transverseCylindricalEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(transverseCylindricalEqualAreaName, () => import('../by-id/transverse-cylindrical-equal-area'), 0.15915494309185496)

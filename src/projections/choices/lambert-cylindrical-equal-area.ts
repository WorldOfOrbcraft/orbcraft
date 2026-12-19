import {lambertCylindricalEqualAreaName} from '../../core/names/lambert-cylindrical-equal-area'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const lambertCylindricalEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(lambertCylindricalEqualAreaName, () => import('../by-id/lambert-cylindrical-equal-area'), 0.15915494309137826)

import {eckertGreifendorffName} from '../../core/names/eckert-greifendorff'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const eckertGreifendorffChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(eckertGreifendorffName, () => import('../by-id/eckert-greifendorff'), 0.1633203706053066)

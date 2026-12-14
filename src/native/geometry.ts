import {batch} from './compute'
import binary from './geometryBinary'
export const geometryKernel=/* @__PURE__ */ batch(binary)

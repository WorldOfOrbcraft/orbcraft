// Print and vector output without Node built-ins: projected rasters of any size, vector map pages, SVG and PDF writers,
// embedded label fonts and print colour handling. Node hosts stream posters with `./production/poster`.
export {projectedRaster, posterLayout, type ProjectedView, type ProjectedRaster, type PosterSize} from './projected'
export {paperSizes, type PaperSize} from './paper'
export {mapDocument, type MapDocumentOptions, type MapDocumentResult, type MapPoint, type MapLine} from './mapDocument'
export {vectorSvg, svgPathData, validateDocument, eachCommand, PathRecorder, type VectorDocument, type VectorLayer, type VectorStyle,
  type PathData, type PathItem, type LabelItem, type LabelStyle, type RasterImage} from './vector'
export {vectorPdf, type PdfOptions, type PdfResult} from './pdf'
export {parseFont, subsetTrueType, buildSfnt, type SfntFont} from './fonts'
export {applyPrintSafe, printSafeRgb, printSafeDefaults, srgbIcc, parseHex, toHex, type ColourMode, type PrintSafeOptions} from './color'
export {canonicalJson} from './canonical'

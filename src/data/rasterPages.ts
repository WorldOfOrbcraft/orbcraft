import {CogError, openCogFile, type CogImage, type RangeSource} from './cog'

// Only the image operations shared by the two window samplers. Keep raw
// samples here: neither legacy entry applies the elevation unit conversion.
export async function nativePages(input: RangeSource | ArrayBuffer | string, options: Parameters<typeof openCogFile>[1] = {}) {
  const file = await openCogFile(input, {...options, tileCacheBytes: 0})
  const images = file.pyramid
  if (!images.every(supported)) return
  function page(image: CogImage) {
    const transform = image.transform
    return {
      getWidth: () => image.width, getHeight: () => image.height,
      getSamplesPerPixel: () => image.samplesPerPixel,
      getGDALNoData: () => image.nodata,
      getGeoKeys: () => ({GTRasterTypeGeoKey: image.pixelIsPoint ? 2 : 1}),
      getOrigin: () => [transform![2], transform![5]],
      getResolution: () => [transform![0], transform![4]],
      getFileDirectory: () => ({getValue(key: string) {
        if (key === 'NewSubfileType') return image.subfileType
        if (key === 'ModelTransformation' && transform) {
          const [a,b,x,c,d,y] = transform
          return [a,b,0,x,c,d,0,y]
        }
      }}),
      readRasters({window,samples,signal}: {window: [number,number,number,number]; samples: number[]; interleave: true; signal?: AbortSignal}) {
        const opts = {sample: samples[0], signal}
        // Preserve wide integers and float64 until after nodata comparison and interpolation.
        return image.bitsPerSample > 32 || (image.bitsPerSample === 32 && image.sampleFormat !== 3)
          ? file.readWindow(image, window, {...opts, precision: 'float64'})
          : file.readWindow(image, window, opts)
      },
    }
  }
  return {
    georeferenced: !!images[0].transform,
    async getImage(index = 0) {return page(images[index])},
    async getImageCount() {return images.length},
    async close() {},
  }
}

function supported(image: CogImage) {
  return [1,2,3].includes(image.sampleFormat) && [1,2].includes(image.planarConfiguration) &&
    [1,5,8,32946,32773].includes(image.compression) &&
    (image.sampleFormat === 3 ? [32,64] : [8,16,32]).includes(image.bitsPerSample) &&
    (image.predictor === 1 || (image.predictor === 2 && image.sampleFormat !== 3) ||
      (image.predictor === 3 && image.sampleFormat === 3))
}

export type NativePages = NonNullable<Awaited<ReturnType<typeof nativePages>>>
export type NativePage = Awaited<ReturnType<NativePages['getImage']>>

export async function tryPages(...args: Parameters<typeof nativePages>) {
  try {return await nativePages(...args)}
  catch (error) {
    if (!(error instanceof CogError) || error.code !== 'unsupported') throw error
  }
}

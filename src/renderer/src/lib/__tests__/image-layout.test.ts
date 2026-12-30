import { describe, expect, it } from 'vitest'
import { getContainedImageSize, getImageFitZoom } from '@/lib/image-layout'

describe('getContainedImageSize', () => {
  it('scales landscape images by max side without cropping', () => {
    expect(getContainedImageSize(800, 600, 400)).toEqual({ width: 400, height: 300 })
  })

  it('scales portrait images by max side without cropping', () => {
    expect(getContainedImageSize(600, 800, 400)).toEqual({ width: 300, height: 400 })
  })

  it('does not upscale smaller images', () => {
    expect(getContainedImageSize(160, 90, 400)).toEqual({ width: 160, height: 90 })
  })

  it('uses the fallback size when dimensions are invalid', () => {
    expect(getContainedImageSize(0, 600, 400)).toEqual({ width: 240, height: 180 })
  })
})

describe('getImageFitZoom', () => {
  it('fits the whole image in the preview container', () => {
    expect(getImageFitZoom(800, 600, 400, 400)).toBe(0.5)
  })

  it('does not upscale images by default', () => {
    expect(getImageFitZoom(200, 100, 400, 400)).toBe(1)
  })

  it('uses rotated dimensions when fitting sideways images', () => {
    expect(getImageFitZoom(800, 600, 600, 800, 1, 90)).toBe(1)
    expect(getImageFitZoom(800, 600, 400, 800, 1, 90)).toBeCloseTo(2 / 3)
  })
})

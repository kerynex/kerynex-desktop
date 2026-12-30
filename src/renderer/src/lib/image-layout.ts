export const CHAT_IMAGE_MAX_SIDE = 400

export interface ImageSize {
  width: number
  height: number
}

export const FALLBACK_CHAT_IMAGE_SIZE: ImageSize = {
  width: 240,
  height: 180
}

function isPositiveFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function getContainedImageSize(
  width: number | null | undefined,
  height: number | null | undefined,
  maxSide = CHAT_IMAGE_MAX_SIDE,
  fallback: ImageSize = FALLBACK_CHAT_IMAGE_SIZE
): ImageSize {
  if (!isPositiveFinite(width) || !isPositiveFinite(height) || !isPositiveFinite(maxSide)) {
    return fallback
  }

  const scale = Math.min(maxSide / width, maxSide / height, 1)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  }
}

export function getImageFitZoom(
  imageWidth: number,
  imageHeight: number,
  containerWidth: number,
  containerHeight: number,
  maxZoom = 1,
  rotation = 0
): number {
  if (
    !isPositiveFinite(imageWidth) ||
    !isPositiveFinite(imageHeight) ||
    !isPositiveFinite(containerWidth) ||
    !isPositiveFinite(containerHeight) ||
    !isPositiveFinite(maxZoom)
  ) {
    return 1
  }

  const normalizedRotation = ((rotation % 360) + 360) % 360
  const isSideways = normalizedRotation === 90 || normalizedRotation === 270
  const fittingWidth = isSideways ? imageHeight : imageWidth
  const fittingHeight = isSideways ? imageWidth : imageHeight

  return Math.min(containerWidth / fittingWidth, containerHeight / fittingHeight, maxZoom)
}

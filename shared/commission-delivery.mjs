// Pure logic for commission file delivery (staff attaching the finished plugin/server-core to a paid
// commission ticket), kept free of R2/D1/env so it can be unit tested without a Worker runtime.

// 1 GiB. Far above the 32 MiB cap on the existing plugin-JAR uploader (that limit exists because of
// D1's ~1 MB per-value ceiling, not because files are naturally small - a full server core bundle with
// plugins/configs/a starter world can be much larger than a single plugin JAR).
export const MAX_DELIVERY_SIZE = 1024 * 1024 * 1024

// Each part (except the last) must be uploaded in one request, so it has to stay well under
// Cloudflare Workers' request body size limit (100 MB on Free/Pro/Business) and still clear R2
// multipart upload's 5 MiB minimum part size. 8 MiB comfortably satisfies both.
export const PART_SIZE = 8 * 1024 * 1024
const MIN_R2_PART_SIZE = 5 * 1024 * 1024

const ALLOWED_EXTENSIONS = new Set(['.jar', '.zip'])

export function isAllowedDeliveryFilename(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,199}$/.test(name)) return false
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return false
  return ALLOWED_EXTENSIONS.has(name.slice(dot).toLowerCase())
}

export function isValidDeliverySize(size) {
  return Number.isInteger(size) && size > 0 && size <= MAX_DELIVERY_SIZE
}

// How many parts an upload of `totalSize` bytes will take at `partSize` bytes per part. Every part
// but the last must be exactly partSize; R2's 5 MiB minimum part size applies only to non-final
// parts, so the last part can be any size from 1 byte up to partSize.
export function plannedPartCount(totalSize, partSize = PART_SIZE) {
  if (!isValidDeliverySize(totalSize)) throw new Error('totalSize is out of range')
  return Math.max(1, Math.ceil(totalSize / partSize))
}

export function isValidPartNumber(partNumber, totalParts) {
  return Number.isInteger(partNumber) && partNumber >= 1 && partNumber <= totalParts
}

export function isValidPartSize(byteLength, partNumber, totalParts, totalSize, partSize = PART_SIZE) {
  if (partNumber < totalParts) return byteLength === partSize && partSize >= MIN_R2_PART_SIZE
  const remainder = totalSize - partSize * (totalParts - 1)
  return byteLength === remainder && remainder > 0
}

export function deliveryObjectKey(ticketId, uploadId, filename) {
  return `commissions/${ticketId}/${uploadId}/${filename}`
}

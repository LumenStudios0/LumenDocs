import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_DELIVERY_SIZE, PART_SIZE,
  isAllowedDeliveryFilename, isValidDeliverySize, plannedPartCount, isValidPartNumber, isValidPartSize, deliveryObjectKey,
} from '../shared/commission-delivery.mjs'

test('isAllowedDeliveryFilename accepts .jar and .zip with a safe name', () => {
  assert.equal(isAllowedDeliveryFilename('ServerCore-Paper-1.21.jar'), true)
  assert.equal(isAllowedDeliveryFilename('commission-delivery.zip'), true)
  assert.equal(isAllowedDeliveryFilename('../../etc/passwd'), false)
  assert.equal(isAllowedDeliveryFilename('malware.exe'), false)
  assert.equal(isAllowedDeliveryFilename('no-extension'), false)
  assert.equal(isAllowedDeliveryFilename(''), false)
  assert.equal(isAllowedDeliveryFilename('.jar'), false)
})

test('isValidDeliverySize enforces the upper bound', () => {
  assert.equal(isValidDeliverySize(1), true)
  assert.equal(isValidDeliverySize(MAX_DELIVERY_SIZE), true)
  assert.equal(isValidDeliverySize(MAX_DELIVERY_SIZE + 1), false)
  assert.equal(isValidDeliverySize(0), false)
  assert.equal(isValidDeliverySize(-5), false)
  assert.equal(isValidDeliverySize(1.5), false)
})

test('plannedPartCount matches whole multiples and rounds up a remainder', () => {
  assert.equal(plannedPartCount(PART_SIZE * 3), 3)
  assert.equal(plannedPartCount(PART_SIZE * 3 + 1), 4)
  assert.equal(plannedPartCount(1), 1)
  assert.throws(() => plannedPartCount(MAX_DELIVERY_SIZE + 1))
})

test('isValidPartNumber bounds against the planned total', () => {
  assert.equal(isValidPartNumber(1, 5), true)
  assert.equal(isValidPartNumber(5, 5), true)
  assert.equal(isValidPartNumber(0, 5), false)
  assert.equal(isValidPartNumber(6, 5), false)
  assert.equal(isValidPartNumber(2.5, 5), false)
})

test('isValidPartSize requires exact PART_SIZE for every part but the last', () => {
  const totalSize = PART_SIZE * 2 + 1234
  const totalParts = plannedPartCount(totalSize)
  assert.equal(totalParts, 3)
  assert.equal(isValidPartSize(PART_SIZE, 1, totalParts, totalSize), true)
  assert.equal(isValidPartSize(PART_SIZE, 2, totalParts, totalSize), true)
  assert.equal(isValidPartSize(1234, 3, totalParts, totalSize), true)
  assert.equal(isValidPartSize(1000, 1, totalParts, totalSize), false) // short non-final part
  assert.equal(isValidPartSize(1000, 3, totalParts, totalSize), false) // wrong final part size
})

test('isValidPartSize allows a tiny final part (R2 has no minimum on the last part)', () => {
  const totalSize = PART_SIZE + 1
  const totalParts = plannedPartCount(totalSize)
  assert.equal(isValidPartSize(1, 2, totalParts, totalSize), true)
})

test('a single-part delivery just needs to match the whole file size', () => {
  const totalSize = 42
  assert.equal(plannedPartCount(totalSize), 1)
  assert.equal(isValidPartSize(42, 1, 1, totalSize), true)
  assert.equal(isValidPartSize(41, 1, 1, totalSize), false)
})

test('deliveryObjectKey namespaces by ticket and upload so re-deliveries never collide', () => {
  assert.equal(
    deliveryObjectKey('t-1', 'u-1', 'Core.jar'),
    'commissions/t-1/u-1/Core.jar',
  )
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import {
  startCommissionDelivery, uploadCommissionDeliveryPart, completeCommissionDelivery, cancelCommissionDelivery, streamCommissionDelivery,
} from '../worker/commission-delivery.js'
import { setCommissionPrice } from '../worker/commission-payments.js'

function fakeBucket() {
  const objects = new Map()
  const multiparts = new Map()
  let nextId = 1
  return {
    objects,
    async createMultipartUpload(key) {
      const uploadId = `mu-${nextId++}`
      multiparts.set(uploadId, { key, parts: new Map() })
      return { uploadId, key }
    },
    resumeMultipartUpload(key, uploadId) {
      return {
        async uploadPart(partNumber, bytes) {
          const multipart = multiparts.get(uploadId)
          if (!multipart) throw new Error('Unknown upload')
          multipart.parts.set(partNumber, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
          return { partNumber, etag: `etag-${partNumber}` }
        },
        async complete(parts) {
          const multipart = multiparts.get(uploadId)
          if (!multipart) throw new Error('Unknown upload')
          const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber)
          const total = ordered.reduce((sum, part) => sum + multipart.parts.get(part.partNumber).length, 0)
          const merged = new Uint8Array(total)
          let offset = 0
          for (const part of ordered) {
            const bytes = multipart.parts.get(part.partNumber)
            merged.set(bytes, offset)
            offset += bytes.length
          }
          objects.set(multipart.key, { bytes: merged, size: merged.length })
          multiparts.delete(uploadId)
        },
        async abort() { multiparts.delete(uploadId) },
      }
    },
    async get(key) {
      const object = objects.get(key)
      return object ? { body: object.bytes, size: object.size } : null
    },
    async delete(key) { objects.delete(key) },
  }
}

async function setup(t) {
  const sqlite = new DatabaseSync(':memory:')
  const directory = new URL('../worker/migrations/community/', import.meta.url)
  for (const file of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) {
    sqlite.exec(await readFile(new URL(file, directory), 'utf8'))
  }
  t.after(() => sqlite.close())
  const state = Symbol('statement')
  const db = {
    prepare(sql) {
      let params = []
      const statement = {
        bind(...values) { params = values; return statement },
        async first() { return sqlite.prepare(sql).get(...params) || null },
        async all() { return { results: sqlite.prepare(sql).all(...params) } },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } } },
        [state]: () => [sql, params],
      }
      return statement
    },
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map((statement) => {
          const [sql, params] = statement[state]()
          return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }
        })
        sqlite.exec('COMMIT')
        return results
      } catch (error) { sqlite.exec('ROLLBACK'); throw error }
    },
  }
  const env = { COMMUNITY_DB: db, COMMISSION_FILES: fakeBucket() }
  return { sqlite, env }
}

function insertPaidCommissionTicket(sqlite, overrides = {}) {
  const row = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', owner_id: 'customer-1', owner_name: 'Alex',
    type: 'commission', title: 'Custom shop GUI', body: 'desc', status: 'open',
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...overrides,
  }
  sqlite.prepare(
    `INSERT INTO community_tickets (id, owner_id, owner_name, type, title, body, status, created_at, updated_at)
     VALUES (@id, @owner_id, @owner_name, @type, @title, @body, @status, @created_at, @updated_at)`,
  ).run(row)
  return row.id
}

async function fullUpload(env, ticketId, filename, bytes, staffId = 'staff-1') {
  const start = await startCommissionDelivery(env, { ticketId, filename, totalSize: bytes.length, staffId })
  assert.ok(!start.error, start.error)
  const partSize = start.partSize
  for (let partNumber = 1; partNumber <= start.totalParts; partNumber++) {
    const slice = bytes.subarray((partNumber - 1) * partSize, partNumber * partSize)
    const result = await uploadCommissionDeliveryPart(env, { ticketId, uploadId: start.uploadId, partNumber, bytes: slice })
    assert.ok(!result.error, result.error)
  }
  return completeCommissionDelivery(env, { ticketId, uploadId: start.uploadId, staffId })
}

test('startCommissionDelivery refuses an unpaid commission', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  const result = await startCommissionDelivery(env, { ticketId: id, filename: 'Core.jar', totalSize: 1000, staffId: 'staff-1' })
  assert.equal(result.status, 409)
})

test('startCommissionDelivery refuses a bad filename or an oversized file', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  env.COMMUNITY_DB.prepare("UPDATE community_tickets SET commission_payment_status = 'paid' WHERE id = ?").bind(id).run()
  const bad = await startCommissionDelivery(env, { ticketId: id, filename: 'virus.exe', totalSize: 1000, staffId: 'staff-1' })
  assert.equal(bad.status, 400)
  const huge = await startCommissionDelivery(env, { ticketId: id, filename: 'Core.jar', totalSize: 2 * 1024 * 1024 * 1024, staffId: 'staff-1' })
  assert.equal(huge.status, 400)
})

test('a small single-part delivery uploads and completes end to end', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  env.COMMUNITY_DB.prepare("UPDATE community_tickets SET commission_payment_status = 'paid' WHERE id = ?").bind(id).run()
  const bytes = new Uint8Array(12345).fill(7)
  const result = await fullUpload(env, id, 'ShopGUI.jar', bytes)
  assert.equal(result.ok, true)
  const row = sqlite.prepare('SELECT commission_delivery_filename, commission_delivery_size, commission_delivered_by FROM community_tickets WHERE id = ?').get(id)
  assert.equal(row.commission_delivery_filename, 'ShopGUI.jar')
  assert.equal(row.commission_delivery_size, bytes.length)
  assert.equal(row.commission_delivered_by, 'staff-1')
  const reply = sqlite.prepare("SELECT body FROM community_replies WHERE ticket_id = ? AND body LIKE '%ready%'").get(id)
  assert.match(reply.body, /ShopGUI\.jar/)
  // the in-progress tracking rows are cleaned up once complete
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS total FROM commission_delivery_uploads WHERE ticket_id = ?').get(id).total, 0)
})

test('a multi-part delivery is reassembled in the right order', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  env.COMMUNITY_DB.prepare("UPDATE community_tickets SET commission_payment_status = 'paid' WHERE id = ?").bind(id).run()
  const PART_SIZE = 8 * 1024 * 1024
  const bytes = new Uint8Array(PART_SIZE * 2 + 777)
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256
  await fullUpload(env, id, 'ServerCore.jar', bytes)
  const key = sqlite.prepare('SELECT commission_delivery_key FROM community_tickets WHERE id = ?').get(id).commission_delivery_key
  const stored = env.COMMISSION_FILES.objects.get(key)
  assert.equal(stored.size, bytes.length)
  assert.deepEqual(stored.bytes, bytes)
})

test('uploadCommissionDeliveryPart rejects a part that does not match the planned size', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  env.COMMUNITY_DB.prepare("UPDATE community_tickets SET commission_payment_status = 'paid' WHERE id = ?").bind(id).run()
  const start = await startCommissionDelivery(env, { ticketId: id, filename: 'Core.jar', totalSize: 20_000_000, staffId: 'staff-1' })
  const wrongSize = await uploadCommissionDeliveryPart(env, { ticketId: id, uploadId: start.uploadId, partNumber: 1, bytes: new Uint8Array(100) })
  assert.equal(wrongSize.status, 400)
})

test('completeCommissionDelivery refuses to finish before every part has arrived', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  env.COMMUNITY_DB.prepare("UPDATE community_tickets SET commission_payment_status = 'paid' WHERE id = ?").bind(id).run()
  const PART_SIZE = 8 * 1024 * 1024
  const start = await startCommissionDelivery(env, { ticketId: id, filename: 'Core.jar', totalSize: PART_SIZE * 2, staffId: 'staff-1' })
  await uploadCommissionDeliveryPart(env, { ticketId: id, uploadId: start.uploadId, partNumber: 1, bytes: new Uint8Array(PART_SIZE) })
  const result = await completeCommissionDelivery(env, { ticketId: id, uploadId: start.uploadId, staffId: 'staff-1' })
  assert.equal(result.status, 409)
})

test('re-delivering a commission replaces the file and deletes the old object', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  env.COMMUNITY_DB.prepare("UPDATE community_tickets SET commission_payment_status = 'paid' WHERE id = ?").bind(id).run()
  await fullUpload(env, id, 'v1.jar', new Uint8Array(10))
  const firstKey = sqlite.prepare('SELECT commission_delivery_key FROM community_tickets WHERE id = ?').get(id).commission_delivery_key
  await fullUpload(env, id, 'v2.jar', new Uint8Array(20))
  const row = sqlite.prepare('SELECT commission_delivery_key, commission_delivery_filename FROM community_tickets WHERE id = ?').get(id)
  assert.equal(row.commission_delivery_filename, 'v2.jar')
  assert.equal(env.COMMISSION_FILES.objects.has(firstKey), false)
  assert.equal(env.COMMISSION_FILES.objects.has(row.commission_delivery_key), true)
})

test('cancelCommissionDelivery aborts the multipart upload and clears tracking rows', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  env.COMMUNITY_DB.prepare("UPDATE community_tickets SET commission_payment_status = 'paid' WHERE id = ?").bind(id).run()
  const start = await startCommissionDelivery(env, { ticketId: id, filename: 'Core.jar', totalSize: 100, staffId: 'staff-1' })
  await uploadCommissionDeliveryPart(env, { ticketId: id, uploadId: start.uploadId, partNumber: 1, bytes: new Uint8Array(100) })
  await cancelCommissionDelivery(env, { ticketId: id, uploadId: start.uploadId })
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS total FROM commission_delivery_uploads').get().total, 0)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS total FROM commission_delivery_parts').get().total, 0)
})

test('streamCommissionDelivery only lets the owning customer or staff download', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  env.COMMUNITY_DB.prepare("UPDATE community_tickets SET commission_payment_status = 'paid' WHERE id = ?").bind(id).run()
  await fullUpload(env, id, 'Core.jar', new Uint8Array([1, 2, 3]))
  const owner = await streamCommissionDelivery(env, { ticketId: id, requesterId: 'customer-1', isStaff: false })
  assert.deepEqual(owner.body, new Uint8Array([1, 2, 3]))
  assert.equal(owner.filename, 'Core.jar')
  const staffAccess = await streamCommissionDelivery(env, { ticketId: id, requesterId: 'staff-1', isStaff: true })
  assert.equal(staffAccess.filename, 'Core.jar')
  const stranger = await streamCommissionDelivery(env, { ticketId: id, requesterId: 'someone-else', isStaff: false })
  assert.equal(stranger.status, 404)
})

test('streamCommissionDelivery reports nothing delivered yet', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertPaidCommissionTicket(sqlite)
  const result = await streamCommissionDelivery(env, { ticketId: id, requesterId: 'customer-1', isStaff: false })
  assert.equal(result.status, 404)
})

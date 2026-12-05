import {
  isAllowedDeliveryFilename, isValidDeliverySize, plannedPartCount, isValidPartNumber, isValidPartSize,
  deliveryObjectKey, PART_SIZE,
} from '../shared/commission-delivery.mjs'

function bucket(env) {
  if (!env.COMMISSION_FILES) throw new Error('Commission file storage is not configured (COMMISSION_FILES R2 binding missing)')
  return env.COMMISSION_FILES
}

async function loadCommissionTicket(env, ticketId) {
  return env.COMMUNITY_DB.prepare(
    'SELECT id, type, title, owner_id, commission_payment_status, commission_delivery_key, commission_delivery_filename FROM community_tickets WHERE id = ?',
  ).bind(ticketId).first()
}

// Staff starts delivering a finished file. Only allowed once the ticket has actually been paid -
// this isn't a general file-attachment feature, it's specifically the commission handoff.
export async function startCommissionDelivery(env, { ticketId, filename, totalSize, staffId }) {
  const ticket = await loadCommissionTicket(env, ticketId)
  if (!ticket || ticket.type !== 'commission') return { error: 'Commission ticket not found', status: 404 }
  if (ticket.commission_payment_status !== 'paid') return { error: 'This commission has not been paid yet', status: 409 }
  if (!isAllowedDeliveryFilename(filename)) return { error: 'Choose a .jar or .zip file with a safe filename', status: 400 }
  if (!isValidDeliverySize(totalSize)) return { error: 'File is too large (limit is 1 GiB)', status: 400 }

  const uploadId = crypto.randomUUID()
  const key = deliveryObjectKey(ticketId, uploadId, filename)
  let multipart
  try {
    multipart = await bucket(env).createMultipartUpload(key)
  } catch (error) {
    console.error('Could not start R2 multipart upload:', error)
    return { error: 'Could not start the upload right now. Please try again shortly.', status: 502 }
  }
  const totalParts = plannedPartCount(totalSize)
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO commission_delivery_uploads (upload_id, ticket_id, r2_key, filename, total_size, total_parts, staff_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(multipart.uploadId, ticketId, key, filename, totalSize, totalParts, staffId, new Date().toISOString()).run()
  return { uploadId: multipart.uploadId, partSize: PART_SIZE, totalParts }
}

async function loadUpload(env, ticketId, uploadId) {
  return env.COMMUNITY_DB.prepare(
    'SELECT * FROM commission_delivery_uploads WHERE upload_id = ? AND ticket_id = ?',
  ).bind(uploadId, ticketId).first()
}

export async function uploadCommissionDeliveryPart(env, { ticketId, uploadId, partNumber, bytes }) {
  const upload = await loadUpload(env, ticketId, uploadId)
  if (!upload) return { error: 'Upload session not found', status: 404 }
  if (!isValidPartNumber(partNumber, upload.total_parts)) return { error: 'Invalid part number', status: 400 }
  if (!isValidPartSize(bytes.byteLength, partNumber, upload.total_parts, upload.total_size)) {
    return { error: 'Part size does not match the planned upload', status: 400 }
  }
  let part
  try {
    const multipart = bucket(env).resumeMultipartUpload(upload.r2_key, uploadId)
    part = await multipart.uploadPart(partNumber, bytes)
  } catch (error) {
    console.error('Could not upload delivery part to R2:', error)
    return { error: 'That part failed to upload. Please retry it.', status: 502 }
  }
  await env.COMMUNITY_DB.prepare(
    'INSERT INTO commission_delivery_parts (upload_id, part_number, etag, size) VALUES (?, ?, ?, ?) ON CONFLICT(upload_id, part_number) DO UPDATE SET etag = excluded.etag, size = excluded.size',
  ).bind(uploadId, partNumber, part.etag, bytes.byteLength).run()
  return { ok: true }
}

export async function completeCommissionDelivery(env, { ticketId, uploadId, staffId }) {
  const upload = await loadUpload(env, ticketId, uploadId)
  if (!upload) return { error: 'Upload session not found', status: 404 }
  const parts = (await env.COMMUNITY_DB.prepare(
    'SELECT part_number, etag FROM commission_delivery_parts WHERE upload_id = ? ORDER BY part_number',
  ).bind(uploadId).all()).results ?? []
  if (parts.length !== upload.total_parts) {
    return { error: `Only ${parts.length} of ${upload.total_parts} parts have been received. Keep uploading before completing.`, status: 409 }
  }
  try {
    const multipart = bucket(env).resumeMultipartUpload(upload.r2_key, uploadId)
    await multipart.complete(parts.map((part) => ({ partNumber: part.part_number, etag: part.etag })))
  } catch (error) {
    console.error('Could not complete R2 multipart upload:', error)
    return { error: 'Could not finish the upload right now. Please try again.', status: 502 }
  }

  const ticket = await loadCommissionTicket(env, ticketId)
  const previousKey = ticket?.commission_delivery_key
  const now = new Date().toISOString()
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare(
      `UPDATE community_tickets
       SET commission_delivery_key = ?, commission_delivery_filename = ?, commission_delivery_size = ?,
           commission_delivered_at = ?, commission_delivered_by = ?, updated_at = ?
       WHERE id = ?`,
    ).bind(upload.r2_key, upload.filename, upload.total_size, now, staffId, now, ticketId),
    env.COMMUNITY_DB.prepare(
      `INSERT INTO community_replies (id, ticket_id, author_id, author_name, staff, body, created_at)
       VALUES (?, ?, ?, 'Lumen Studios', 1, ?, ?)`,
    ).bind(crypto.randomUUID(), ticketId, staffId, `Your commission is ready: ${upload.filename}. Use the Download button on this ticket to get it.`, now),
    env.COMMUNITY_DB.prepare('DELETE FROM commission_delivery_uploads WHERE upload_id = ?').bind(uploadId),
    env.COMMUNITY_DB.prepare('DELETE FROM commission_delivery_parts WHERE upload_id = ?').bind(uploadId),
  ])
  // Best-effort: drop the previous delivered file (if this is a re-delivery) so it doesn't linger in
  // R2 forever. Not fatal if it fails - the ticket already points at the new file either way.
  if (previousKey && previousKey !== upload.r2_key) {
    try { await bucket(env).delete(previousKey) } catch (error) { console.error('Could not delete previous commission delivery:', error) }
  }
  return { ok: true, filename: upload.filename }
}

export async function cancelCommissionDelivery(env, { ticketId, uploadId }) {
  const upload = await loadUpload(env, ticketId, uploadId)
  if (!upload) return { error: 'Upload session not found', status: 404 }
  try {
    await bucket(env).resumeMultipartUpload(upload.r2_key, uploadId).abort()
  } catch (error) { console.error('Could not abort R2 multipart upload:', error) }
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare('DELETE FROM commission_delivery_uploads WHERE upload_id = ?').bind(uploadId),
    env.COMMUNITY_DB.prepare('DELETE FROM commission_delivery_parts WHERE upload_id = ?').bind(uploadId),
  ])
  return { ok: true }
}

// Streams the delivered file back to whoever is allowed to see it: the ticket's own customer, or staff.
export async function streamCommissionDelivery(env, { ticketId, requesterId, isStaff }) {
  const ticket = await loadCommissionTicket(env, ticketId)
  if (!ticket) return { error: 'Ticket not found', status: 404 }
  if (!isStaff && ticket.owner_id !== requesterId) return { error: 'Ticket not found', status: 404 }
  if (!ticket.commission_delivery_key) return { error: 'Nothing has been delivered on this ticket yet', status: 404 }
  const object = await bucket(env).get(ticket.commission_delivery_key)
  if (!object) return { error: 'The delivered file could not be found. Contact staff.', status: 404 }
  return { body: object.body, filename: ticket.commission_delivery_filename, size: object.size }
}

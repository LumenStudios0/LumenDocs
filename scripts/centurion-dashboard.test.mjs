import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanPerf, perfStatements } from '../worker/plugin-dashboard-centurion.js'

test('cleanPerf clamps and drops unexpected values', () => {
  const perf = cleanPerf({
    mspt: 51.234, tps: [19.9, 'x', 50, 4], stage: 9, players: -3, worlds: [{ n: 'world\u0000', e: 10, c: 5, vd: 99 }, null, 'x'],
    features: { lagShield: true, 'bad key!': true, villagers: 'yes' }, clocks: ['world 1,2', 5, ''],
    pregen: { world: 'world', percent: 150, done: 10, total: 20 }, spikes: [{ at: 1, peak: 80.04, seconds: 12 }], performanceActions: false,
  })
  assert.equal(perf.mspt, 51.23)
  assert.deepEqual(perf.tps, [19.9, 0, 40])
  assert.equal(perf.stage, 3)
  assert.equal(perf.players, 0)
  assert.deepEqual(perf.worlds, [{ n: 'world', e: 10, c: 5, p: 0, vd: 64, sd: 0 }])
  assert.deepEqual(perf.features, { lagShield: true, villagers: false })
  assert.deepEqual(perf.clocks, ['world 1,2'])
  assert.equal(perf.pregen.percent, 100)
  assert.equal(perf.performanceActions, false)
  assert.equal(cleanPerf(null), null)
  assert.equal(cleanPerf('x'), null)
})

test('perfStatements samples at most once a minute', () => {
  const calls = []
  const env = { COMMUNITY_DB: { prepare: sql => ({ bind: (...args) => { calls.push([sql, args]); return { sql } } }) } }
  const now = 10_000_000
  assert.equal(perfStatements(env, { id: 's', perf_sample_at: now - 1000 }, now, { mspt: 5 }).length, 1)
  assert.equal(perfStatements(env, { id: 's', perf_sample_at: now - 61000 }, now, { mspt: 5 }).length, 3)
  assert.equal(perfStatements(env, { id: 's' }, now, undefined).length, 0)
})

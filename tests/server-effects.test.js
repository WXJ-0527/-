'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { createCoffeeServer } = require('../server')

const line = { id: '1', temp: '冰', sugar: '无糖', qty: 2 }
const batch = { type: 'batchAdd', lines: [line], requestId: 'batch-1', now: 12 }
const stock = { type: 'restock', id: '1', storeId: 's1', qty: 3, requestId: 'stock-1', now: 34 }
const order = { type: 'checkout', requestId: 'order-1' }

async function experiment(t) {
  const dir = mkdtempSync(join(tmpdir(), 'daybreak-effects-'))
  const file = join(dir, 'demo.sqlite')
  const active = new Set()
  t.after(async () => {
    for (const close of active) await close()
    rmSync(dir, { recursive:true, force:true })
  })
  async function connect() {
    const server = createCoffeeServer({ dbPath:file })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + server.address().port + '/api/'
    const close = async () => {
      await new Promise(resolve => server.close(resolve))
      active.delete(close)
    }
    active.add(close)
    return {
      close,
      get: async () => (await fetch(url + 'state')).json(),
      post: async (version, action, status = 200) => {
        const response = await fetch(url + 'actions', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version, action })
        })
        const data = await response.json()
        assert.equal(response.status, status, data.error)
        if (status !== 200) assert.match(data.error, /[\u4e00-\u9fff]/)
        return data
      }
    }
  }
  return { connect, api:await connect(), file }
}

test('concurrent batch and restock attempts charge the same intent only once, even across restart', async t => {
  const { api, connect, file } = await experiment(t)
  const peer = await connect()
  const before = Date.now()
  const [first, again] = await Promise.all([api.post(1, batch), peer.post(1, batch)])
  assert.deepEqual(first, again)
  assert.equal(first.version, 2)
  assert.equal(first.state.cart[0].qty, 2)
  assert.ok(first.state.batchReceipts[0].at >= before)
  await api.post(1, stock, 409)
  const [updated, retry] = await Promise.all([peer.post(2, stock), api.post(2, stock)])
  assert.deepEqual(updated, retry)
  assert.equal(updated.state.stockLog.length, 1)
  assert.ok(updated.state.stockLog[0].at >= before && updated.state.stockLog[0].at <= Date.now())
  assert.equal(updated.state.stock['1'], 15)
  const paid = await api.post(3, order)
  assert.equal(paid.state.stock['1'], 13)
  const moved = await peer.post(4, { type:'store', storeId:'s2' })
  await peer.close()
  await api.close()
  const started = await connect()
  assert.deepEqual(await started.post(1, batch), moved)
  assert.deepEqual(await started.post(2, stock), moved)
  assert.deepEqual(await started.post(3, order), moved)
  const db = new DatabaseSync(file)
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM effects').get().n, 2)
    assert.equal(db.prepare('SELECT count(*) AS n FROM audit').get().n, 5)
  } finally { db.close() }
})

test('a rejected basket never applies a prefix, and nested price fields cannot bypass receipt checks', async t => {
  const { api } = await experiment(t)
  const start = await api.get()
  for (const action of [
    { ...batch, lines:[line, { ...line, qty:11, temp:'热' }] },
    { ...batch, lines:[line, { ...line, price:0 }] },
    { ...batch, lines:[line, null] }, { ...batch, lines:[] },
    { ...batch, lines:[{ ...line, qty:'2' }] }, { ...batch, lines:[{ ...line, id:'5', qty:21 }] },
    { ...batch, lines:[{ ...line, temp:'超冰' }] }, { ...stock, qty:0 },
    { ...stock, qty:100 }, { ...stock, storeId:'s3' }, { ...stock, price:100 },
    { ...stock, qty:2.5 }, { ...stock, id:'999' }, { ...stock, requestId:'' }
  ]) await api.post(1, action, 400)
  assert.deepEqual(await api.get(), start)
  const applied = await api.post(1, batch)
  await api.post(1, { ...batch, lines:[{ ...line, total:0 }] }, 400)
  assert.deepEqual(await api.get(), applied)
})

test('the API persists a separate manager branch without changing the shopping location or cart', async t => {
  const { api, connect } = await experiment(t)
  const bag = await api.post(1, batch)
  const target = { ...stock, storeId:'s2' }
  const received = await api.post(2, target)
  assert.equal(received.state.storeId, 's1')
  assert.deepEqual(received.state.stock, bag.state.stock)
  assert.deepEqual(received.state.cart, bag.state.cart)
  assert.equal(received.state.stockByStore.s1['1'], 12)
  assert.equal(received.state.stockByStore.s2['1'], 15)
  assert.equal(received.state.stockLog[0].storeId, 's2')
  await api.close()
  const next = await connect()
  assert.deepEqual(await next.post(2, target), received)
  const paid = await next.post(3, order)
  assert.equal(paid.state.orders[0].storeId, 's1')
  assert.equal(paid.state.stock['1'], 10)
  const changed = await next.post(4, { type:'store', storeId:'s2' })
  assert.equal(changed.state.stock['1'], 15)
})

test('a reused key with different content or a different command conflicts even when the version matches', async t => {
  const { api } = await experiment(t)
  await api.post(1, batch)
  await api.post(2, stock)
  const paid = await api.post(3, order)
  for (const action of [
    { ...stock, storeId:'s2' }, { ...stock, qty:2 }, { ...batch, lines:[{ ...line, qty:3 }] },
    { ...stock, requestId:order.requestId }, { ...order, requestId:stock.requestId },
    { ...batch, requestId:order.requestId }, { ...order, requestId:batch.requestId },
    { ...stock, requestId:batch.requestId }, { ...batch, requestId:stock.requestId }
  ]) await api.post(paid.version, action, 409)
  assert.deepEqual(await api.get(), paid)
})

test('upgrade preserves a v1 database with an existing checkout receipt and ongoing cart', async t => {
  const { api, connect, file } = await experiment(t)
  await api.post(1, { type:'add', ...line })
  await api.post(2, order)
  const old = await api.post(3, { type:'add', ...line })
  await api.close()
  const db = new DatabaseSync(file)
  try {
    db.exec("DROP TABLE effects; UPDATE workspace SET snapshot = json_remove(snapshot, '$.stockLog', '$.batchReceipts')")
  } finally { db.close() }
  const current = await connect()
  assert.deepEqual(await current.get(), old)
  assert.deepEqual(await current.post(2, order), old)
  const increased = await current.post(4, stock)
  assert.equal(increased.state.stock['1'], 13)
  assert.equal(increased.state.orders.length, 1)
  assert.equal(increased.state.cart[0].qty, 2)
})

test('a failed effect receipt insert rolls back stock, log and audit version', async t => {
  const { api, file } = await experiment(t)
  const before = await api.get()
  const db = new DatabaseSync(file)
  try {
    db.exec(`CREATE TRIGGER fail_effect BEFORE INSERT ON effects
      BEGIN SELECT RAISE(ABORT, 'injected fault'); END;`)
    const log = t.mock.method(console, 'error', () => {})
    await api.post(1, stock, 500)
    log.mock.restore()
    assert.deepEqual(await api.get(), before)
    assert.equal(db.prepare('SELECT max(version) AS n FROM audit').get().n, 1)
    db.exec('DROP TRIGGER fail_effect')
    assert.equal((await api.post(1, stock)).version, 2)
  } finally { db.close() }
})

'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { createCoffeeServer } = require('../server')

const add = { type: 'add', id: '1', temp: '冰', sugar: '少糖', qty: 1 }
const place = { type: 'checkout', requestId: 'test-checkout-0001', couponId: 'welcome', note: '请提供杯套' }

async function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'daybreak-api-'))
  const dbPath = join(directory, 'orders.sqlite')
  const servers = new Set()
  async function open() {
    const server = createCoffeeServer({ dbPath })
    servers.add(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    const request = async (path, params = {}) => {
      const response = await fetch(base + path, params)
      const data = await response.json()
      if (!response.ok) assert.match(data.error, /[\u4e00-\u9fff]/)
      return { status: response.status, ...data }
    }
    return {
      request,
      get: () => request('/api/state'),
      post: (version, action) => request('/api/actions', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version, action })
      }),
      close: async () => {
        await new Promise(resolve => server.close(resolve))
        servers.delete(server)
      }
    }
  }
  t.after(async () => {
    for (const server of servers) await new Promise(resolve => server.close(resolve))
    rmSync(directory, { recursive: true, force: true })
  })
  return { api: await open(), open, dbPath }
}

test('checkout uses server time, integer prices and persistent stock, coupon and audit data', async t => {
  const { api, open, dbPath } = await setup(t)
  const start = await api.get()
  assert.equal(start.version, 1)
  const cart = await api.post(start.version, add)
  const before = Date.now()
  const result = await api.post(cart.version, { ...place, now: 111 })
  assert.equal(result.status, 200)
  assert.equal(result.version, 3)
  const order = result.state.orders[0]
  assert.equal(order.total, 1300)
  assert.equal(order.discount, 500)
  assert.equal(order.simulated, true)
  assert.ok(order.createdAt >= before && order.createdAt <= Date.now())
  assert.equal(result.state.stock['1'], start.state.stock['1'] - 1)
  await api.close()
  const restarted = await open()
  assert.deepEqual(await restarted.get(), result)
  assert.deepEqual(await restarted.post(cart.version, place), result)
  const db = new DatabaseSync(dbPath)
  try {
    const timeline = db.prepare('SELECT action FROM audit ORDER BY version').all()
    assert.deepEqual(timeline.map(row => row.action), ['init', 'add', 'checkout'])
    assert.equal(db.prepare('SELECT order_id FROM receipts').get().order_id, order.id)
    assert.throws(() => db.exec('DELETE FROM audit'), /append-only audit/)
  } finally {
    db.close()
  }
})

test('two local clients competing for one revision can only write once', async t => {
  const { api, open } = await setup(t)
  const peer = await open()
  const { version } = await api.get()
  const writes = await Promise.all([api.post(version, add), peer.post(version, add)])
  assert.deepEqual(writes.map(result => result.status).sort(), [200, 409])
  const current = await peer.get()
  assert.equal(current.version, version + 1)
  const [one, two] = await Promise.all([api.post(current.version, place), peer.post(current.version, place)])
  assert.equal(one.status, 200)
  assert.deepEqual(one, two)
  assert.equal(one.state.orders.length, 1)
  assert.equal(one.version, current.version + 1)
  assert.equal((await api.post(current.version, { ...place, requestId: 'other-operation' })).status, 409)
  assert.equal((await api.post(one.version, { ...place, note: '另一笔订单' })).status, 409)
})

test('retry after cancellation returns the latest snapshot and never checks out a new basket', async t => {
  const { api } = await setup(t)
  const start = await api.get()
  const cart = await api.post(start.version, add)
  const order = await api.post(cart.version, place)
  const cancel = await api.post(order.version, { type: 'cancel', orderId: order.state.orders[0].id })
  assert.equal(cancel.status, 200)
  assert.equal(cancel.state.stock['1'], start.state.stock['1'])
  const next = await api.post(cancel.version, add)
  assert.deepEqual(await api.post(cart.version, place), next)
  assert.equal(next.state.orders.length, 1)
  const purchased = await api.post(next.version, { ...place, requestId: 'test-checkout-0002' })
  assert.equal(purchased.state.orders[0].discount, 500)
})

test('malformed commands, invalid selections and attempts to set prices leave state unchanged', async t => {
  const { api } = await setup(t)
  const start = await api.get()
  for (const operation of [null, {}, { type: 'not-an-action' }, { ...add, qty: -1 },
    { ...add, price: 1 }, { ...add, id: '404' }, { ...add, id: '2', temp: '热' }, place]) {
    assert.equal((await api.post(start.version, operation)).status, 400)
  }
  assert.equal((await api.post('1', add)).status, 400)
  assert.equal((await api.post(start.version, { ...place, note: 'x'.repeat(17000) })).status, 413)
  assert.equal((await api.request('/api/actions', { method: 'POST', body: '{}' })).status, 415)
  assert.equal((await api.request('/api/actions', {
    method: 'POST', body: '{', headers: { 'Content-Type': 'application/json' }
  })).status, 400)
  assert.equal((await api.request('/api/actions')).status, 405)
  assert.equal((await api.request('/server.js')).status, 404)
  assert.deepEqual(await api.get(), start)
})

test('a failed receipt insert rolls back the order, stock and audit in the same transaction', async t => {
  const { api, dbPath } = await setup(t)
  const cart = await api.post(1, add)
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`CREATE TRIGGER simulate_failure BEFORE INSERT ON receipts
             BEGIN SELECT RAISE(ABORT, 'test failure'); END;`)
    const log = t.mock.method(console, 'error', () => {})
    const failure = await api.post(cart.version, place)
    log.mock.restore()
    assert.equal(failure.status, 500)
    assert.deepEqual(await api.get(), cart)
    assert.equal(db.prepare('SELECT max(version) AS version FROM audit').get().version, cart.version)
    db.exec('DROP TRIGGER simulate_failure')
    assert.equal((await api.post(cart.version, place)).status, 200)
  } finally {
    db.close()
  }
})

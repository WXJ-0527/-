'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { initialState, reduce } = require('../miniprogram/lib/commerce.js')
const { overview, sampleOrders } = require('../miniprogram/lib/analytics.js')
const { PRODUCTS, COUPONS } = require('../miniprogram/lib/catalog.js')

const now = new Date(2027, 0, 2, 12, 30).getTime()
const ago = days => new Date(2027, 0, 2 - days, 9, 0).getTime()
const pure = { now, includeDemo: false }

function sale(id, at, product = '1', qty = 1, options = {}) {
  let state = initialState()
  if (options.storeId) state = reduce(state, { type: 'store', storeId: options.storeId })
  state = reduce(state, { type: 'add', id: product, qty })
  state = reduce(state, { type: 'checkout', now: at, requestId: id, couponId: options.couponId })
  const order = Object.assign({}, state.orders[0], { id })
  if (options.status) order.status = options.status
  return order
}

test('local calendar windows include zero days, leap day and New Year without mutating orders', () => {
  const state = initialState()
  state.orders = [sale('new', now), sale('old', ago(6)), sale('previous', ago(7)), sale('ignored', ago(14))]
  const snapshot = JSON.stringify(state)
  const summary = overview(state, pure)
  assert.deepEqual(summary.daily.map(day => day.key), [
    '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'
  ])
  assert.deepEqual(summary.daily.map(day => day.count), [1, 0, 0, 0, 0, 0, 1])
  assert.equal(summary.daily[4].label, '12/31')
  assert.deepEqual(summary.daily[4].orders, [])
  assert.equal(summary.previousRevenue, 1800)
  assert.equal(summary.delta, 100)
  assert.equal(JSON.stringify(state), snapshot)
  const leap = overview(state, { includeDemo: false, now: new Date(2024, 2, 1, 0, 0).getTime() })
  assert.equal(leap.daily[5].key, '2024-02-29')
  assert.equal(leap.revenue, 0)
  assert.equal(leap.average, 0)
  assert.equal(leap.delta, null)
})

test('valid payments, net revenue, gross menu sales, discount and cancellation reconcile', () => {
  const state = initialState()
  state.orders = [
    sale('discounted', ago(0), '1', 2, { couponId: 'pair', status: '已完成' }),
    sale('in-progress', now, '5', 1, { status: '制作中' }),
    sale('ready', ago(1), '1', 1, { status: '待取餐' }),
    sale('queued', ago(2), '3', 1, { couponId: 'welcome' }),
    sale('cancel', ago(0), '1', 4, { status: '已取消', couponId: 'pair' }),
    sale('different-store', ago(0), '4', 1, { storeId: 's2' }),
    sale('future', now + 1),
    sale('before', ago(13), '1', 3),
    sale('previous-cancel', ago(9), '1', 2, { status: '已取消' })
  ]
  const r = overview(state, pure)
  assert.deepEqual([r.revenue, r.count, r.cups, r.discount, r.canceled, r.average], [7500, 4, 5, 1300, 1, 1875])
  assert.equal(r.previousRevenue, 5400)
  assert.equal(r.delta, 38.9)
  assert.equal(r.demoCount, 0)
  assert.deepEqual(r.top[0], { id: '1', name: '生椰拿铁', cups: 3, total: 5400 })
  assert.equal(r.top.reduce((sum, row) => sum + row.total, 0), r.revenue + r.discount)
  assert.equal(r.daily.reduce((sum, day) => sum + day.total, 0), r.revenue)
  const today = r.daily[6]
  assert.deepEqual([today.count, today.cups, today.canceled, today.orders.length], [2, 3, 1, 3])
  assert.equal(today.orders[0].id, 'in-progress')
  assert.equal(overview(state, { ...pure, storeId: 's2' }).revenue, 1800)
})

test('a one-day period has its own baseline and ignores older weeks', () => {
  const state = initialState()
  state.orders = [sale('yesterday', ago(1)), sale('older', ago(2))]
  const result = overview(state, { ...pure, days: 1 })
  assert.equal(result.daily.length, 1)
  assert.equal(result.previousRevenue, 1800)
  assert.equal(result.delta, -100)
  assert.deepEqual(result.top, [])
  assert.equal(overview(state, { ...pure, days: 30 }).daily.length, 30)
  assert.throws(() => overview(state, { days: 2 }), /30/)
  assert.throws(() => overview(state, { storeId: 'missing' }), /门店/)
  assert.throws(() => overview(state, { now: NaN }), /时间/)
})

test('weighted replenishment uses the same seven-day input for every display range', () => {
  const state = initialState()
  state.stockByStore.s2['1'] = 6
  const storeId = 's2'
  state.orders = [
    sale('a', ago(0), '1', 4, { storeId }), sale('b', ago(6), '1', 7, { storeId }),
    sale('c', ago(7), '1', 12, { storeId }), sale('d', ago(0), '1', 12),
    sale('e', ago(0), '1', 4, { storeId, status: '已取消' })
  ]
  // (4×7 + 7×1) / 28 = 1.25. Trigger = ceil(1.25×3) + 2 = 6. Target = 8.
  for (const [days, sold] of [[1, 4], [7, 11], [30, 23]]) {
    const row = overview(state, { ...pure, days, storeId }).inventory.find(item => item.id === '1')
    assert.deepEqual(row, { id: '1', name: '生椰拿铁', stock: 6, sold, demand: 1.25, threshold: 6, low: true, suggested: 2 })
  }
  const switched = reduce(state, { type: 'store', storeId })
  const restocked = reduce(switched, { type: 'restock', id: '1', storeId, qty: 2, now, requestId: 'receive' })
  const after = overview(restocked, { ...pure, storeId }).inventory.find(row => row.id === '1')
  assert.equal(after.stock, 8)
  assert.equal(after.low, false)
  assert.equal(after.suggested, 0)
  assert.equal(after.threshold, 6)
})

test('samples are deterministic, time-bounded, explicitly labeled and priced using the real menu', () => {
  const endOfDay = new Date(2027, 0, 2, 23, 59, 59).getTime()
  const orders = sampleOrders(endOfDay)
  assert.deepEqual(sampleOrders(now), orders.filter(row => row.createdAt <= now))
  assert.equal(new Set(orders.map(o => o.id)).size, orders.length)
  const volumes = new Map()
  const statuses = new Set()
  for (const o of orders) {
    assert.equal(o.demo, true)
    assert.equal(o.simulated, true)
    assert.match(o.id, /^DEMO-/)
    assert.ok(o.createdAt <= endOfDay)
    assert.ok(o.createdAt >= new Date(2027, 0, 2 - 59).getTime())
    const key = o.storeId + new Date(o.createdAt).toDateString()
    volumes.set(key, (volumes.get(key) || 0) + 1)
    statuses.add(o.status)
    const voucher = COUPONS.find(c => c.id === o.couponId)
    assert.equal(o.discount, voucher ? voucher.discount : 0)
    if (voucher) assert.ok(o.subtotal >= voucher.min)
    assert.equal(o.total, o.subtotal - o.discount)
    assert.equal(o.subtotal, o.lines.reduce((amount, line) => amount + line.amount, 0))
    assert.equal(o.count, o.lines.reduce((n, line) => n + line.qty, 0))
    for (const line of o.lines) {
      const product = PRODUCTS.find(p => p.id === line.id)
      assert.equal(line.price, product.price)
      assert.ok(product.temps.includes(line.temp) && product.sugars.includes(line.sugar))
      assert.equal(line.key, [line.id, line.temp, line.sugar].join('|'))
      assert.equal(line.amount, line.price * line.qty)
    }
  }
  assert.equal(volumes.size, 120)
  assert.ok([...volumes.values()].every(n => n >= 6 && n <= 17))
  assert.deepEqual(statuses, new Set(['已完成', '已取消']))
})

test('turning off samples leaves only submitted orders and actual stock, with no hidden baseline', () => {
  const state = initialState()
  const empty = overview(state, pure)
  assert.equal(empty.revenue + empty.demoCount + empty.count + empty.canceled, 0)
  assert.ok(empty.inventory.every(item => item.sold === 0 && item.demand === 0 && item.threshold === 2))
  const withDemo = overview(state, { now })
  const projected = sampleOrders(now).filter(o => o.storeId === 's1' && o.createdAt >= new Date(2027, 0, 2 - 6).getTime())
  assert.equal(withDemo.demoCount, projected.length)
  assert.ok(withDemo.inventory.some(row => row.low && row.suggested > 0))
  const added = reduce(state, { type: 'add', id: '1' })
  const paid = reduce(added, { type: 'checkout', requestId: 'real', now, couponId: 'welcome' })
  const mixed = overview(paid, { now })
  assert.equal(mixed.revenue, withDemo.revenue + 1300)
  assert.equal(mixed.count, withDemo.count + 1)
  assert.equal(mixed.demoCount, withDemo.demoCount)
  const only = overview(paid, pure)
  assert.equal(only.revenue, 1300)
  assert.equal(only.inventory.find(item => item.id === '1').stock, 11)
  assert.equal(paid.orders.length, 1)
  assert.equal(only.daily[6].orders[0].id, paid.orders[0].id)
})

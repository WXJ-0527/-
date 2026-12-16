'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { PRODUCTS, STORES, COUPONS } = require('../miniprogram/lib/catalog.js')
const { initialState, quote, reduce } = require('../miniprogram/lib/commerce.js')

const now = 1786000000000
const add = (state, id, extra = {}) => reduce(state, { type: 'add', id, ...extra })
const pay = (state, requestId, extra = {}) => reduce(state, { type: 'checkout', now, requestId, ...extra })
const change = (state, type, orderId = 'DB1001') => reduce(state, { type, orderId })
const switchTo = (state, storeId) => reduce(state, { type: 'store', storeId })
const reload = state => JSON.parse(JSON.stringify(state))

test('menu, store and coupon data are deterministic, usable and isolated between sessions', () => {
  const a = initialState()
  const b = initialState()
  assert.deepEqual(a, b)
  assert.deepEqual(PRODUCTS.map(p => p.id), ['1', '2', '3', '4', '5', '6', '7', '8', '9'])
  for (const p of PRODUCTS) {
    assert.ok(Number.isSafeInteger(p.price) && p.price >= 1200 && p.price <= 2500)
    assert.equal(quote(add(a, p.id)).subtotal, p.price)
    for (const branch of STORES) assert.equal(a.stockByStore[branch.id][p.id], p.stock)
  }
  a.stock['1'] = 0
  a.coupons[0].discount = 999999
  assert.equal(b.stock['1'], 12)
  assert.equal(b.coupons[0].discount, 500)
  assert.equal(COUPONS[0].discount, 500)
})

test('same variants merge, changes remain immutable, quantity zero removes just one variant', () => {
  const original = add(initialState(), '1')
  const saved = reload(original)
  const merged = add(original, '1', { qty: 2 })
  assert.deepEqual(original, saved)
  const hot = add(merged, '1', { temp: '热', sugar: '少糖' })
  assert.equal(hot.cart.length, 2)
  assert.equal(quote(hot).count, 4)
  assert.deepEqual(quote(hot).lines.map(x => x.amount), [5400, 1800])
  const next = reduce(hot, { type: 'qty', key: hot.cart[0].key, qty: 0 })
  assert.equal(next.cart.length, 1)
  assert.equal(next.cart[0].temp, '热')
  assert.equal(quote(reduce(next, { type: 'clear' })).total, 0)
  assert.equal(hot.cart[0].qty, 3)
})

test('unsupported recipes, noninteger quantities, invalid stores and malformed actions are rejected', () => {
  const state = initialState()
  assert.throws(() => add(state, '2', { temp: '热' }), { code: 'TEMP' })
  assert.throws(() => add(state, '1', { sugar: '十倍糖' }), { code: 'SUGAR' })
  assert.throws(() => add(state, 1), { code: 'PRODUCT' })
  assert.throws(() => switchTo(state, 's0'), { code: 'STORE' })
  for (const qty of ['1', 1.1, -1, 0, NaN, Infinity, null]) {
    assert.throws(() => add(state, '1', { qty }), { code: 'QTY' })
  }
  assert.throws(() => reduce(state, { type: 'qty', key: 'missing', qty: 1 }), { code: 'CART_LINE' })
  assert.throws(() => reduce(state, null), { code: 'ACTION' })
  assert.deepEqual(state, initialState())
})

test('prices come from the catalog; coupons have a minimum and cannot be stacked or reused', () => {
  const cheap = add(initialState(), '5', { price: 1 })
  assert.throws(() => quote(cheap, 'welcome'), { code: 'COUPON_MIN' })
  const bag = add(initialState(), '1')
  bag.cart[0].price = 0
  const bill = quote(bag, 'welcome')
  assert.deepEqual([bill.subtotal, bill.discount, bill.total], [1800, 500, 1300])
  assert.throws(() => quote(bag, ['welcome', 'pair']), { code: 'COUPON' })
  const saved = pay(bag, 'one', { couponId: 'welcome', note: '  不要吸管  ' })
  assert.equal(saved.orders[0].note, '不要吸管')
  const next = add(saved, '1', { qty: 2 })
  assert.throws(() => pay(next, 'two', { couponId: 'welcome' }), { code: 'COUPON' })
  assert.equal(quote(next, 'pair').total, 2800)
  const both = pay(next, 'two', { couponId: 'pair' })
  assert.equal(both.coupons.length, 0)
  assert.deepEqual(change(both, 'cancel').coupons.map(c => c.id), ['welcome'])
})

test('availability is shared between variants; checkout rechecks inventory before deducting', () => {
  const bag = add(initialState(), '1', { qty: 11 })
  const full = add(bag, '1', { temp: '热' })
  assert.throws(() => add(full, '1', { sugar: '少糖' }), { code: 'STOCK' })
  assert.throws(() => reduce(full, { type: 'qty', key: full.cart[1].key, qty: 2 }), { code: 'STOCK' })
  const stale = reload(full)
  stale.stock['1'] = 9
  assert.throws(() => pay(stale, 'sold'), { code: 'STOCK' })
  assert.equal(stale.orders.length, 0)
  assert.equal(stale.coupons.length, 2)
  const paid = pay(full, 'full')
  assert.equal(paid.stock['1'], 0)
  assert.throws(() => add(paid, '1'), { code: 'STOCK' })
  assert.equal(full.stock['1'], 12)
})

test('checkout is durable and idempotent after reload, even with a fresh cart or cancellation', () => {
  const bag = add(initialState(), '1')
  const request = { couponId: 'welcome' }
  const paid = pay(bag, 'req-1', request)
  const order = paid.orders[0]
  assert.equal(order.id, 'DB1001')
  assert.equal(order.pickupCode, 'A001')
  assert.equal(order.status, '待制作')
  assert.equal(order.paymentStatus, '模拟已支付')
  assert.equal(order.simulated, true)
  assert.equal(order.createdAt, now)
  assert.deepEqual(paid.cart, [])
  assert.strictEqual(pay(paid, 'req-1', request), paid)
  const next = add(reload(paid), '2')
  assert.strictEqual(pay(next, 'req-1', request), next)
  const canceled = reload(change(next, 'cancel'))
  assert.strictEqual(pay(canceled, 'req-1', request), canceled)
  assert.equal(canceled.cart.length, 1)
  assert.equal(canceled.orders.length, 1)
  assert.equal(canceled.orders[0].paymentStatus, '模拟已退款')
  assert.equal(canceled.stock['1'], bag.stock['1'])
  assert.deepEqual(canceled.coupons, COUPONS)
  assert.throws(() => change(canceled, 'cancel'), { code: 'STATUS' })
  assert.throws(() => change(canceled, 'advance'), { code: 'STATUS' })
})

test('store switching checks the whole bag; a refund credits only the original branch', () => {
  const sold = pay(add(initialState(), '8', { qty: 6 }), 'strawberry')
  const second = add(switchTo(reload(sold), 's2'), '8')
  assert.throws(() => switchTo(second, 's1'), { code: 'STOCK' })
  assert.equal(second.storeId, 's2')
  const otherOrder = pay(second, 'another')
  const restored = change(reload(otherOrder), 'cancel', 'DB1001')
  assert.equal(restored.stock['8'], 5)
  assert.equal(restored.stockByStore.s1['8'], 6)
  assert.equal(restored.stockByStore.s2['8'], 5)
  const bag = add(restored, '8')
  assert.deepEqual(switchTo(bag, 's1').cart, bag.cart)
  assert.deepEqual(restored.orders.map(o => o.id), ['DB1002', 'DB1001'])
})

test('production moves forward once per action and closes the cancellation window', () => {
  let state = pay(add(initialState(), '3'), 'make')
  for (const status of ['制作中', '待取餐', '已完成']) {
    state = change(state, 'advance')
    assert.equal(state.orders[0].status, status)
    assert.throws(() => change(state, 'cancel'), { code: 'STATUS' })
  }
  assert.throws(() => change(state, 'advance'), { code: 'STATUS' })
  assert.throws(() => change(state, 'advance', 'missing'), { code: 'ORDER' })
})

test('invalid checkout metadata cannot consume a coupon, create a receipt or clear the cart', () => {
  assert.throws(() => pay(initialState(), 'empty'), { code: 'EMPTY' })
  const state = add(initialState(), '3')
  const snapshot = reload(state)
  assert.throws(() => pay(state, '   '), { code: 'REQUEST_ID' })
  assert.throws(() => pay(state, 'id', { now: -1 }), { code: 'TIME' })
  assert.throws(() => pay(state, 'id', { note: '字'.repeat(101) }), { code: 'NOTE' })
  assert.throws(() => pay(state, 'id', { couponId: 'invalid' }), { code: 'COUPON' })
  assert.deepEqual(state, snapshot)
})

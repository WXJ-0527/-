'use strict'

const { test } = require('node:test')
const assert = require('node:assert/strict')
const { initialState, reduce, quote } = require('../miniprogram/lib/commerce')

const now = 1786000000000
const latte = { id: '1', temp: '冰', sugar: '少糖', qty: 2 }
const hot = { ...latte, temp: '热', qty: 1 }
const batch = { type: 'batchAdd', lines: [latte, hot], requestId: 'basket-1', now }
const restock = { type: 'restock', storeId: 's1', id: '1', qty: 3, requestId: 'stock-1', now }
const checkout = { type: 'checkout', requestId: 'checkout-1', now }
const reload = input => JSON.parse(JSON.stringify(input))

test('batchAdd atomically merges identical variants and preserves different recipes and existing items', () => {
  const state = reduce(initialState(), { type: 'add', ...latte })
  const before = reload(state)
  const updated = reduce(state, { ...batch, lines: [latte, hot, latte] })
  assert.deepEqual(state, before)
  assert.deepEqual(updated.cart.map(row => row.qty), [6, 1])
  assert.equal(quote(updated).total, 7 * 1800)
  assert.deepEqual(updated.stock, state.stock)
  assert.equal(updated.batchReceipts.length, 1)
  const attempted = reload(state)
  const shortage = { ...batch, lines: [{ ...hot, qty: 9 }, latte] }
  assert.throws(() => reduce(attempted, shortage), { code: 'STOCK' })
  assert.deepEqual(attempted, before)
  assert.equal(reduce(attempted, batch).cart[0].qty, 4)
})

test('batchAdd rejects incomplete, forged or oversized batches before committing any part', () => {
  const state = initialState()
  const exact = { ...batch, lines: Array.from({ length: 10 }, () => ({ ...latte, id: '5' })) }
  assert.equal(quote(reduce(state, exact)).count, 20)
  const invalid = [
    { ...batch, lines: null }, { ...batch, lines: [] },
    { ...batch, lines: Array(11).fill(hot) },
    { ...batch, lines: [{ ...latte, id: '5', qty: 20 }, hot] },
    { ...batch, total: 0 }, { ...batch, price: 1 }, { ...batch, requestId: ' ' },
    { ...batch, now: -10 }, { ...batch, now: undefined },
    ...[null, false, [], {}, { id: '1' }, { ...hot, price: 1 }, { ...hot, extra: { price: 0 } },
      { ...hot, key: '1|热|少糖' }, { ...hot, qty: '2' }, { ...hot, qty: 0 }, { ...hot, qty: 1.5 },
      { ...hot, id: '2' }, { ...hot, sugar: '特甜' }, { ...hot, temp: undefined }]
      .map(line => ({ ...batch, lines: [latte, line] }))
  ]
  for (const action of invalid) assert.throws(() => reduce(state, action))
  assert.deepEqual(state, initialState())
})

test('restock updates only the selected branch and keeps an immutable, newest-first history', () => {
  const first = initialState()
  const second = reduce(first, restock)
  const third = reduce(reload(second), { ...restock, now: now + 10, requestId: 'stock-2', qty: 5 })
  assert.equal(first.stock['1'], 12)
  assert.equal(second.stock['1'], 15)
  assert.equal(third.stock['1'], 20)
  assert.equal(third.stockByStore.s1['1'], 20)
  assert.equal(third.stockByStore.s2['1'], 12)
  assert.deepEqual(third.stockLog, [
    { id:'1', storeId:'s1', qty:5, before:15, after:20, at:now+10, requestId:'stock-2' },
    { id:'1', storeId:'s1', qty:3, before:12, after:15, at:now, requestId:'stock-1' }
  ])
  assert.equal(second.stockLog.length, 1)
  const otherBranch = reduce(third, { type: 'store', storeId: 's2' })
  assert.equal(otherBranch.stock['1'], 12)
  assert.strictEqual(reduce(otherBranch, restock), otherBranch)
})

test('a manager can restock another branch without moving or repricing the customer bag', () => {
  const bag = reload(reduce(initialState(), batch))
  const saved = reload(bag)
  const replenished = reduce(bag, { ...restock, storeId:'s2' })
  assert.deepEqual(bag, saved)
  assert.equal(replenished.storeId, 's1')
  assert.strictEqual(replenished.stock, bag.stock)
  assert.strictEqual(replenished.cart, bag.cart)
  assert.deepEqual(quote(replenished), quote(bag))
  assert.equal(replenished.stockByStore.s1['1'], 12)
  assert.equal(replenished.stockByStore.s2['1'], 15)
  assert.equal(replenished.stockLog[0].storeId, 's2')
  const switched = reduce(reload(replenished), { type:'store', storeId:'s2' })
  assert.equal(switched.stock['1'], 15)
  const other = reduce(reload(switched), { ...restock, storeId:'s1', requestId:'stock-2' })
  assert.equal(other.stock['1'], 15)
  assert.equal(other.stockLog[0].before, 12)
})

test('restock validates quantity, request metadata, caps, product and extra fields', () => {
  const state = initialState()
  state.stock['1'] = 900
  assert.equal(reduce(state, { ...restock, qty: 99 }).stock['1'], 999)
  for (const qty of [0, -1, 100, 1.2, '2', true, null, Infinity, undefined]) {
    assert.throws(() => reduce(state, { ...restock, qty }), { code: 'QTY' })
  }
  for (const extra of [{ id:'x' }, { storeId:'s3' }, { price:0 }, { before:10 },
    { requestId:' ' }, { requestId:'x'.repeat(129) }, { now:NaN }]) {
    assert.throws(() => reduce(state, { ...restock, ...extra }))
  }
  state.stock['1'] = 997
  assert.throws(() => reduce(state, restock), { code:'STOCK' })
  assert.equal(state.stockLog.length, 0)
})

test('receipts survive checkout and reload, reject changed contents and do not cross operation types', () => {
  const state = reduce(reduce(reduce(initialState(), batch), restock), checkout)
  const saved = reload(state)
  const reordered = { qty:2, sugar:'少糖', temp:'冰', id:'1' }
  assert.strictEqual(reduce(saved, { ...batch, lines:[reordered, hot], now:now + 100 }), saved)
  assert.strictEqual(reduce(saved, { ...restock, now:now + 100 }), saved)
  assert.deepEqual(saved.cart, [])
  for (const change of [
    { ...batch, lines:[hot] }, { ...batch, lines:[hot, latte] }, { ...restock, qty:4 },
    { ...restock, storeId:'s2' }, { ...restock, id:'2' }, { ...batch, requestId:restock.requestId },
    { ...restock, requestId:batch.requestId }, { ...checkout, requestId:restock.requestId },
    { ...checkout, requestId:batch.requestId }, { ...restock, requestId:checkout.requestId },
    { ...batch, requestId:checkout.requestId }
  ]) assert.throws(() => reduce(saved, change), { code:'REQUEST_CONFLICT' })
  assert.deepEqual(saved, state)
})

test('v1 snapshots without the new log arrays retain inventory, orders and the current bag', () => {
  const paid = reduce(reduce(initialState(), { type:'add', ...latte }), checkout)
  const legacy = reload(reduce(paid, { type:'add', ...hot }))
  delete legacy.stockLog
  delete legacy.batchReceipts
  assert.strictEqual(reduce(legacy, checkout), legacy)
  const updated = reduce(reduce(legacy, restock), batch)
  assert.equal(updated.stock['1'], 13)
  assert.equal(updated.orders.length, 1)
  assert.equal(quote(updated).count, 4)
  assert.equal(updated.stockLog.length, 1)
  assert.equal(updated.batchReceipts.length, 1)
})

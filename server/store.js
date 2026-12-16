'use strict'

const { mkdirSync } = require('node:fs')
const { dirname } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { initialState, reduce, effectKey } = require('../miniprogram/lib/commerce')

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const schema = `
  PRAGMA busy_timeout = 3000;
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS workspace (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    version INTEGER NOT NULL CHECK (version >= 1),
    snapshot TEXT NOT NULL CHECK (json_valid(snapshot))
  ) STRICT;

  CREATE TABLE IF NOT EXISTS audit (
    version INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    action TEXT NOT NULL,
    order_id TEXT
  ) STRICT;

  CREATE TABLE IF NOT EXISTS receipts (
    request_id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL UNIQUE,
    signature TEXT NOT NULL,
    version INTEGER NOT NULL REFERENCES audit(version)
  ) STRICT;

  -- Keep the v1 checkout table and its order_id constraints intact.
  CREATE TABLE IF NOT EXISTS effects (
    request_id TEXT PRIMARY KEY,
    action TEXT NOT NULL CHECK (action IN ('batchAdd', 'restock')),
    signature TEXT NOT NULL,
    version INTEGER NOT NULL UNIQUE REFERENCES audit(version)
  ) STRICT;

  CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit
    BEGIN SELECT RAISE(ABORT, 'append-only audit'); END;
  CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit
    BEGIN SELECT RAISE(ABORT, 'append-only audit'); END;
`

// Check receipts and revisions inside the same SQLite write transaction.
// No await between acquiring the writer lock and committing the snapshot.
function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function receiptFor(action) {
  if (action.type === 'batchAdd' || action.type === 'restock') return effectKey(action)
  if (action.type !== 'checkout') return null
  const { requestId, couponId = '', note = '' } = action
  if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 128 ||
      typeof note !== 'string' || typeof couponId !== 'string') {
    throw new ApiError(400, '下单请求编号、优惠券或备注格式有误。')
  }
  return { id: requestId.trim(), signature: JSON.stringify([couponId, note.trim()]) }
}

function openStore(filename) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true })
  const db = new DatabaseSync(filename)
  try {
    db.exec(schema)
    const load = db.prepare('SELECT version, snapshot FROM workspace WHERE id = 1')
    const update = db.prepare('UPDATE workspace SET version = ?, snapshot = ? WHERE id = 1 AND version = ?')
    const receipt = db.prepare(`
      SELECT 'checkout' AS action, signature FROM receipts WHERE request_id = ?
      UNION ALL
      SELECT action, signature FROM effects WHERE request_id = ?
    `)
    const record = db.prepare('INSERT INTO receipts(request_id, order_id, signature, version) VALUES (?, ?, ?, ?)')
    const effect = db.prepare('INSERT INTO effects(request_id, action, signature, version) VALUES (?, ?, ?, ?)')
    const append = db.prepare('INSERT INTO audit(version, at, action, order_id) VALUES (?, ?, ?, ?)')
    transaction(db, () => {
      if (!load.get()) {
        db.prepare('INSERT INTO workspace(id, version, snapshot) VALUES (1, 1, ?)').run(JSON.stringify(initialState()))
        append.run(1, Date.now(), 'init', null)
      }
    })

    function read() {
      const { version, snapshot } = load.get()
      const state = Object.assign({ stockLog: [], batchReceipts: [] }, JSON.parse(snapshot))
      return { state, version }
    }

    function apply(version, action) {
      const key = domain(() => receiptFor(action))
      return transaction(db, () => {
        const current = read()
        const prior = key && receipt.get(key.id, key.id)
        if (prior) {
          if (prior.action !== action.type || prior.signature !== key.signature) {
            throw new ApiError(409, '此请求编号已用于其他操作，请重新确认。')
          }
          // A retry can arrive after another action, even after cancellation.
          // Return the current revision so the client does not roll back its UI.
          return current
        }
        if (version !== current.version) throw new ApiError(409, '数据已更新，请刷新后重新确认。')
        const now = Date.now()
        const command = { ...action, now }
        if (key) command.requestId = key.id
        const state = domain(() => reduce(current.state, command))
        const checkout = action.type === 'checkout'
        const orderId = checkout ? state.orders.find(order => order.requestId === key.id)?.id : action.orderId
        if (checkout && !orderId) throw Error('Checkout did not produce an order')
        const next = version + 1
        const result = update.run(next, JSON.stringify(state), version)
        if (result.changes !== 1) throw new ApiError(409, '数据已更新，请刷新后重新确认。')
        append.run(next, now, action.type, orderId ?? null)
        if (checkout) record.run(key.id, orderId, key.signature, next)
        else if (key) effect.run(key.id, action.type, key.signature, next)
        return { state, version: next }
      })
    }

    return { read, apply, close: () => db.close() }
  } catch (error) {
    db.close()
    throw error
  }
}

function domain(run) {
  try {
    return run()
  } catch (error) {
    if (error.code === 'REQUEST_CONFLICT') throw new ApiError(409, error.message)
    if (error.code && !String(error.code).startsWith('ERR_')) throw new ApiError(400, error.message)
    throw error
  }
}

module.exports = { openStore, ApiError }

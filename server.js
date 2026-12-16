'use strict'

const { createServer } = require('node:http')
const { join } = require('node:path')
const { openStore, ApiError } = require('./server/store')

const maxBytes = 16 * 1024
const fields = new Map([
  ['add', ['id', 'temp', 'sugar', 'qty']],
  ['batchAdd', ['lines', 'requestId']],
  ['restock', ['storeId', 'id', 'qty', 'requestId']],
  ['qty', ['key', 'qty']],
  ['clear', []],
  ['store', ['storeId']],
  ['checkout', ['requestId', 'couponId', 'note']],
  ['advance', ['orderId']],
  ['cancel', ['orderId']]
])

function respond(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(JSON.stringify(data))
}

function validate(data) {
  const { action, version } = data ?? {}
  if (!Number.isSafeInteger(version) || version < 1 ||
      Object.keys(data).some(k => !['version', 'action'].includes(k))) {
    throw new ApiError(400, '请提交版本号和操作对象。')
  }
  const allowed = fields.get(action?.type)
  if (!allowed || Object.keys(action).some(k => !['type', 'now', ...allowed].includes(k))) {
    throw new ApiError(400, '操作类型或字段不受支持。')
  }
  for (const name of allowed) {
    if (!Object.hasOwn(action, name)) continue
    const valid = name === 'qty' ? Number.isSafeInteger(action[name])
      : name === 'lines' ? Array.isArray(action.lines) : typeof action[name] === 'string'
    if (!valid) throw new ApiError(400, '请检查操作参数的数据类型。')
  }
  return { version, action }
}

async function readCommand(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, '请采用 application/json 提交。')
  }
  const tooLarge = () => new ApiError(413, '请求内容不能超过 16 KiB。')
  if (Number(req.headers['content-length']) > maxBytes) throw tooLarge()
  const chunks = []
  let length = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > maxBytes) throw tooLarge()
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw new ApiError(400, '请求内容不是有效的 UTF-8 JSON。')
  }
  return validate(data)
}

async function dispatch(req, res, store) {
  const port = req.socket.localPort
  const suffix = port === 80 ? '' : ':' + port
  if (!['127.0.0.1' + suffix, 'localhost' + suffix].includes(req.headers.host)) {
    throw new ApiError(403, '请从本机访问演示服务。')
  }
  const path = req.url.split('?', 1)[0]
  if (path === '/api/state' && req.method === 'GET') return respond(res, 200, store.read())
  if (path === '/api/actions' && req.method === 'POST') {
    const { version, action } = await readCommand(req)
    return respond(res, 200, store.apply(version, action))
  }
  if (path === '/api/state' || path === '/api/actions') {
    res.setHeader('Allow', path === '/api/state' ? 'GET' : 'POST')
    throw new ApiError(405, '此接口不支持该请求方法。')
  }
  throw new ApiError(404, '未找到该接口。')
}

function createCoffeeServer({ dbPath = process.env.DAYBREAK_DB || join(__dirname, '.data/daybreak.sqlite') } = {}) {
  const store = openStore(dbPath)
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
    dispatch(req, res, store).catch(error => {
      req.resume()
      if (res.destroyed || res.writableEnded) return
      if (error instanceof ApiError) return respond(res, error.status, { error: error.message })
      if (error.errcode === 5) return respond(res, 503, { error: '数据库正忙，请稍后再试。' })
      console.error('Daybreak service error', error.code || error.name)
      respond(res, 500, { error: '服务暂时不可用，请稍后再试。' })
    })
  })
  server.once('close', store.close)
  return server
}

module.exports = { createCoffeeServer }

if (require.main === module) {
  const port = Number(process.env.PORT || 4317)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('PORT 必须是 1 至 65535 的整数')
  const server = createCoffeeServer()
  server.once('error', error => {
    console.error(error.code === 'EADDRINUSE' ? '端口已被占用，请设置其他 PORT。' : '本地服务启动失败。')
    server.close()
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => console.log('初醒咖啡 → http://127.0.0.1:' + port + '/api/state'))
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
}

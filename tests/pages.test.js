'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { build } = require('../scripts/preview')
const base = path.resolve(__dirname, '../miniprogram')
const app = require('../miniprogram/app.json')
const db = require('../miniprogram/lib/store')

function localClient() {
  const storage = new Map()
  const destinations = []
  global.wx = {
    getStorageSync: k => structuredClone(storage.get(k)),
    setStorageSync: (k,v) => storage.set(k,structuredClone(v)),
    removeStorageSync: k => storage.delete(k),
    showToast() {},
    switchTab: options => destinations.push(options.url),
    navigateTo: options => destinations.push(options.url),
    showModal: options => options.success({confirm:true})
  }
  return destinations
}
function page(name, options={}) {
  const file = path.join(base,'pages',name,'index.js')
  let model
  global.Page = definition => { model = definition }
  delete require.cache[file]
  require(file)
  model.setData = patch => Object.assign(model.data,patch)
  if (model.onLoad) model.onLoad(options)
  model.paint(db.state())
  return model
}
const tap = dataset => ({currentTarget:{dataset}})

test('registered pages, events, tab images and preview build stay in sync', () => {
  for (const route of app.pages) {
    const file = path.join(base,route)
    const template = fs.readFileSync(file + '.wxml','utf8')
    JSON.parse(fs.readFileSync(file+'.json','utf8'))
    let handlers
    global.Page = object => { handlers = object }
    delete require.cache[require.resolve(file+'.js')]
    require(file+'.js')
    for (const [,method] of template.matchAll(/(?:bindtap|bindinput|catchtap)="(\w+)"/g)) {
      assert.equal(typeof handlers[method], 'function', route + ' needs ' + method)
    }
  }
  for (const tab of app.tabBar.list) {
    assert.ok(app.pages.includes(tab.pagePath))
    for (const name of [tab.iconPath, tab.selectedIconPath]) assert.ok(fs.statSync(path.join(base,name)).size > 0)
  }
  const preview = build()
  assert.ok(preview.includes('初醒咖啡'))
  assert.ok(!preview.includes('src="http'))
})

test('encoded AI selections, coupon calculation and double taps create just one order', async () => {
  const nav = localClient()
  const p = page('product',{id:'1',temp:encodeURIComponent('热'),sugar:encodeURIComponent('少糖')})
  assert.equal(p.data.temp,'热')
  assert.equal(p.data.sugar,'少糖')
  await p.add()
  assert.equal(nav.at(-1),'/pages/menu/index')
  const c = page('checkout')
  assert.equal(c.data.total,'13')
  await c.adjust(tap({idx:0,by:1}))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(c.data.total,'28')
  await Promise.all([c.pay(),c.pay()])
  assert.equal(db.state().orders.length,1)
  assert.equal(db.state().stock['1'],10)
  assert.equal(nav.at(-1),'/pages/orders/index')
})

test('staff can finish a prior store order without changing the customer shopping location', async () => {
  localClient()
  await db.dispatch({type:'add',id:'1'})
  await db.dispatch({type:'checkout',requestId:'visit-s1',now:1})
  await db.dispatch({type:'store',storeId:'s2'})
  const staff = page('staff',{storeId:'s1'})
  assert.equal(staff.data.shop.id,'s1')
  assert.equal(staff.data.open.length,1)
  const action = tap({id:staff.data.open[0].id})
  await staff.advance(action)
  await staff.advance(action)
  await staff.advance(action)
  assert.equal(db.state().orders[0].status,'已完成')
  assert.equal(staff.data.done,1)
  assert.equal(db.state().storeId,'s2')
})

test('failed API connection preserves the local account and cart', async () => {
  localClient()
  await db.dispatch({type:'add',id:'2'})
  global.wx.request = params => params.fail()
  await assert.rejects(db.useServer(true), /未连接/)
  assert.equal(db.live(),false)
  assert.equal(db.state().cart[0].id,'2')
})

const db = require('../../lib/store.js')
Page(Object.assign({}, db.life(), {
  data:{ coupons:[], online:false, orderCount:0, shop:{} },
  paint(s) {
    this.setData({
      online:db.live(), orderCount:s.orders.length, shop:db.storeFor(s.storeId),
      coupons:s.coupons.map(c=>({ id:c.id,name:c.name,amount:db.money(c.discount),min:db.money(c.min) }))
    })
  },
  async mode() {
    const online = db.live()
    const ok = await db.confirm(online ? '切换到离线体验？' : '连接本地 SQLite 服务？',
      online ? '当前接口数据不会被删除，将恢复本设备的离线记录。' :
        '请在开发者工具联调时先启动本地接口。接口数据与离线数据相互独立，浏览器预览仅支持离线体验。','切换')
    if (!ok) return
    try {
      await db.useServer(!online)
      this.paint(db.state())
      db.toast(online ? '已恢复离线体验' : '已连接本地服务')
    } catch (e) { db.toast(e.message) }
  },
  async reset() {
    if (await db.confirm('重置离线演示？','将清空本机的模拟订单和购物袋，恢复初始库存与两张优惠券。','重置')) {
      db.reset()
      this.paint(db.state())
      db.toast('已重置离线数据')
    }
  },
  orders() { wx.switchTab({url:'/pages/orders/index'}) }
}))

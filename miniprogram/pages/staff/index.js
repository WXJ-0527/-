const db = require('../../lib/store.js')
const { STORES } = require('../../lib/catalog.js')
Page(Object.assign({}, db.life(), {
  data:{ open:[], done:0, cups:0, revenue:'0', busy:false, shop:{}, inventory:[] },
  onLoad(opts) { this.branch = db.storeFor(opts.storeId) ? opts.storeId : db.state().storeId },
  chooseStore() {
    wx.showActionSheet({
      itemList:STORES.map(s=>s.name),
      success:res=>{ this.branch = STORES[res.tapIndex].id; this.reload() }
    })
  },
  paint(s) {
    const orders = s.orders.filter(o=>o.storeId===this.branch).map(db.formatOrder)
    const valid = orders.filter(o=>!o.cancelled)
    this.setData({
      shop:db.storeFor(this.branch), open:orders.filter(o=>o.active).reverse(),
      done:orders.filter(o=>o.status==='已完成').length,
      revenue:db.money(valid.reduce((sum,o)=>sum+o.total,0)),
      cups:valid.reduce((sum,o)=>sum+o.count,0),
      inventory:db.menu(s).map(p=>({id:p.id,name:p.name,left:s.stockByStore[this.branch][p.id]}))
    })
  },
  async advance(e) {
    const id = e.currentTarget.dataset.id
    const o = this.data.open.find(item=>item.id===id)
    if (!o) return
    if (o.status==='待取餐' && !await db.confirm('确认已交付？','请先核对顾客取餐号 ' + o.pickupCode + '。','确认交付')) return
    if (await this.commit({type:'advance',orderId:id})) db.toast('已更新订单 ' + id)
  },
  toOrders() { wx.switchTab({url:'/pages/orders/index'}) }
}))

const db = require('../../lib/store.js')
Page(Object.assign({}, db.life(), {
  data:{ orders:[], filters:['全部订单','进行中','已结束'], current:'全部订单', busy:false },
  onShow() { this.setData({current:'全部订单'}); this.reload() },
  paint(s) {
    const all = s.orders.map(db.formatOrder)
    this.setData({orders:all.filter(o => this.data.current === '全部订单' ||
      (this.data.current === '进行中' ? o.active : !o.active))})
  },
  filter(e) { this.setData({current:e.currentTarget.dataset.name}); this.paint(db.state()) },
  staff(e) { wx.navigateTo({ url:'/pages/staff/index?storeId=' + e.currentTarget.dataset.store }) },
  async cancel(e) {
    const id = e.currentTarget.dataset.id
    if (await db.confirm('取消订单 ' + id + '？','本次模拟支付将退回，库存和已用优惠券将恢复。','取消订单')) {
      if (await this.commit({type:'cancel',orderId:id})) db.toast('已取消，库存与优惠已恢复')
    }
  },
  copy(e) { wx.setClipboardData({data:e.currentTarget.dataset.id}) }
}))

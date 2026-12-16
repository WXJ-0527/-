const db = require('../../lib/store.js')

Page(Object.assign({}, db.life(), {
  data: {
    busy:false, drinkList:[], groups:['全部','招牌特调','经典咖啡','轻乳与茶'],
    group:'全部', count:0, total:'0', shop:{}, term:'', searching:false
  },
  paint(s) {
    const bill = db.quote(s)
    const { group, term } = this.data
    const drinkList = db.menu(s).filter(p => (group === '全部' || group === p.category) &&
      (p.name + p.tags.join('') + p.desc).includes(term.trim()))
    this.setData({ drinkList, shop: db.storeFor(s.storeId), count:bill.count, total:db.money(bill.total) })
  },
  filter(e) { this.setData({ group:e.currentTarget.dataset.name }); this.paint(db.state()) },
  showSearch() {
    this.setData({ searching:!this.data.searching, group:'全部', term:'' })
    this.paint(db.state())
  },
  input(e) { this.setData({term:e.detail.value}); this.paint(db.state()) },
  pick() { wx.switchTab({ url:'/pages/picker/index' }) },
  select(e) { wx.navigateTo({ url:'/pages/product/index?id=' + e.currentTarget.dataset.id }) },
  bag() { wx.navigateTo({ url:'/pages/checkout/index' }) },
  onShareAppMessage() { return { title:'初醒咖啡，今天想喝哪一杯？', path:'/pages/menu/index' } }
}))

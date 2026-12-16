const db = require('../../lib/store.js')
const { STORES } = require('../../lib/catalog.js')
const { overview } = require('../../lib/analytics.js')

function stamp(at) {
  const d = new Date(at)
  const pad = n => n < 10 ? '0'+n : String(n)
  return pad(d.getMonth()+1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

function showYuan(fen) {
  const parts = db.money(fen).split('.')
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return parts.join('.')
}

Page(Object.assign({}, db.life(), {
  data:{
    shop:{}, days:7, includeDemo:true, busy:false,
    periods:[{n:1,label:'今天'},{n:7,label:'近 7 天'},{n:30,label:'近 30 天'}],
    tabs:['概览','库存','补货记录'], tab:'概览',
    inventory:[], low:0, list:[], logs:[], top:[], bars:[], revenue:'0', count:0, cups:0,
    average:'0', growth:'', selected:'', expanded:false, warning:'', editId:'', quantity:'', showAll:false
  },
  onLoad(opts) {
    this.branch = db.storeFor(opts.storeId) ? opts.storeId : db.state().storeId
    this.lastIntent = null
  },
  paint(s) {
    const { days, includeDemo, selected, showAll } = this.data
    const model = overview(s, { storeId:this.branch, days, includeDemo })
    this.model = model
    const highest = Math.max(1,...model.daily.map(x=>x.total))
    const focus = model.daily.find(d=>d.key===selected) || model.daily[days-1]
    const bars = model.daily.map((day,i)=>({
      key:day.key, label:day.label,
      tick:days===30 ? (i%7===0 && i!==28 ? day.label : i===29 ? day.label : '') : day.label,
      height:day.total ? Math.max(2, Math.round(day.total/highest*100)) : 0,
      title:day.label + ' 收款 ' + db.money(day.total) + ' 元'
    }))
    const top = model.top.slice(0,showAll ? 9 : 3).map((p,i)=>Object.assign({},p,{
      rank:i+1, share:Math.round(p.cups/model.cups*100),
      fraction:Math.round(p.cups/model.top[0].cups*100)
    }))
    const growth = model.delta===null ? '上期无收款' : '较上期 ' + (model.delta>0?'+':'') + model.delta + '%'
    const logs = (s.stockLog || []).filter(l=>l.storeId===this.branch).map(l=>({
      key:l.requestId, name:db.drinkFor(l.id).name, qty:l.qty,
      before:l.before, after:l.after, date:stamp(l.at)
    }))
    const inventory = model.inventory.map(p=>Object.assign({},p,{demandText:p.demand.toFixed(1)}))
    this.setData({
      shop:db.storeFor(this.branch), revenue:showYuan(model.revenue), top, bars, growth,
      count:model.count, cups:model.cups, average:db.money(model.average),
      canceled:model.canceled, discounts:db.money(model.discount),
      demoCount:model.demoCount, ownCount:model.count + model.canceled - model.demoCount,
      low:inventory.filter(p=>p.low).length, inventory, logs,
      showToggle:model.top.length>3,
      dense:days===30, single:days===1, periodStart:bars[0].label, periodEnd:bars[days-1].label
    })
    this.showDay(focus)
  },
  showDay(d) {
    this.setData({
      selected:d.key, selectedDate:d.label, selectedTotal:db.money(d.total), selectedCount:d.count, selectedCups:d.cups,
      list:this.data.expanded ? d.orders.map(o=>({
        id:o.id, demo:Boolean(o.demo), time:stamp(o.createdAt).slice(6),
        description:o.lines.map(l=>l.name+' ×'+l.qty).join('、'),
        short:o.demo ? '样例 '+o.pickupCode : o.id, status:o.status,
        price:o.status==='已取消' ? '已撤销' : '¥'+db.money(o.total)
      })) : []
    })
  },
  period(e) {
    const days = Number(e.currentTarget.dataset.days)
    this.setData({days,selected:'',expanded:false,editId:''})
    this.paint(db.state())
  },
  showRank() { this.setData({showAll:!this.data.showAll}); this.paint(db.state()) },
  day(e) {
    const d = this.model.daily.find(item=>item.key===e.currentTarget.dataset.key)
    if (d) this.showDay(d)
  },
  detail() {
    this.setData({expanded:!this.data.expanded})
    this.showDay(this.model.daily.find(d=>d.key===this.data.selected))
  },
  changeTab(e) {
    this.setData({tab:e.currentTarget.dataset.name,editId:'',warning:''})
  },
  pickStore() {
    wx.showActionSheet({
      itemList:STORES.map(s=>s.name),
      success:r=>{
        this.branch = STORES[r.tapIndex].id
        this.lastIntent = null
        this.setData({selected:'',expanded:false,editId:'',warning:''})
        this.paint(db.state())
      }
    })
  },
  toggleDemo() {
    this.setData({includeDemo:!this.data.includeDemo,expanded:false,editId:'',warning:''})
    this.paint(db.state())
  },
  explain() {
    wx.showModal({
      title:'指标口径',showCancel:false,confirmText:'知道了',
      content:'净收款按下单时间统计，扣除优惠并剔除取消单。上期为此前相同天数，本期含今天尚未结束的时段。\n\n补货按最近 7 天加权日销量估算，越近权重越高。预警线为 3 天预计销量向上取整后加 2 杯，建议再多备约 1 天。样例参与统计，不会自动改动库存。'
    })
  },
  edit(e) {
    const id=e.currentTarget.dataset.id
    const p=this.data.inventory.find(item=>item.id===id)
    if (!p || this.data.busy) return
    this.setData({editId:this.data.editId===id?'':id,quantity:String(Math.min(99,p.suggested||1)),warning:''})
  },
  input(e) { this.setData({quantity:e.detail.value,warning:''}) },
  async receive() {
    if (this.confirming || this.data.busy) return
    const {editId,quantity,inventory,shop} = this.data
    const p = inventory.find(item=>item.id===editId)
    if (!p) return
    const qty=Number(quantity)
    if (!/^[1-9]\d?$/.test(quantity) || qty+p.stock>999) {
      return this.setData({warning:'请填写 1 到 99 的整数，入库后不能超过 999 杯。'})
    }
    const signature=[shop.id,p.id,qty,p.stock].join('|')
    if (!this.lastIntent || this.lastIntent.signature!==signature) {
      this.lastIntent={signature,key:db.requestId()}
    }
    this.confirming=true
    try {
      if (!await db.confirm('确认模拟入库？',shop.name+' · '+p.name+'\n可售库存从 '+p.stock+' 杯增加到 '+(p.stock+qty)+' 杯。此操作会更新演示门店库存。','确认入库')) return
      if (this.branch!==shop.id || db.state().stockByStore[shop.id][p.id]!==p.stock) {
        await this.reload()
        return db.toast('库存已变化，请重新确认')
      }
      const ok = await this.commit({type:'restock',storeId:shop.id,id:p.id,qty,requestId:this.lastIntent.key,now:Date.now()})
      if (ok) {
        this.lastIntent=null
        this.setData({editId:'',quantity:'',warning:''})
        db.toast('入库成功，已记录变更')
      }
    } finally { this.confirming=false }
  }
}))

const { PRODUCTS } = require('./catalog.js')
const { recommend } = require('./recommend.js')

// One request group represents N identical cups. Neither the parser nor the
// optimizer writes to the bag. The application must confirm and recheck stock.
const MAX_GROUPS = 8
const SEARCH_LIMIT = 40000
const EXPLICIT_QTY = /(\d+)杯/g
const MONEY = '(\\d+(?:\\.\\d{1,2})?)(?:元钱?|块钱?)?'
const KIND = /拿铁|美式|咖啡|椰香|椰奶|椰乳|抹茶|乌龙|蜜桃|白桃|草莓|鲜牛乳|燕麦|果茶|茶饮|要茶|喝茶|奶咖|海盐|黑糖|焦糖|柑橘|清爽|清醒|提神|醒脑|果香|果味|奶香|微苦|解渴|茶香|果酸|醇厚|丝滑|顺滑|便宜|实惠|植物基/
const NAMES = PRODUCTS.slice().sort((a,b) => b.name.length - a.name.length)

function amountText(fen) {
  return '¥' + (fen / 100).toFixed(2).replace(/\.00$/, '')
}

function cnInteger(token) {
  const digit = c => c === '两' ? 2 : '零一二三四五六七八九'.indexOf(c)
  if (token.length === 1 && token !== '十' && token !== '百') return digit(token)
  const m = token.match(/^(?:([一二两三四五六七八九])百)?零?(?:([一二两三四五六七八九]?)十)?([一二三四五六七八九]?)$/)
  if (!m || (m[1] && m[3] && !m[2] && !token.includes('零') && !token.includes('十'))) return '？'
  return (m[1] ? 100 * digit(m[1]) : 0) + (token.includes('十') ? 10 * (m[2] ? digit(m[2]) : 1) : 0) + (m[3] ? digit(m[3]) : 0)
}

function prepare(input) {
  return input.trim().replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 65248))
    .replace(/[ \t　]+/g, '').replace(/[、,；;\n。+＋]/g, '，')
    .replace(/[￥¥]/g, '')
    .replace(/[零一二两三四五六七八九十百]+(?=杯|块|元|以内|以下|封顶|之内|$)/g, cnInteger)
    .replace(/(?:来|要|点|加)杯/g, '来1杯')
}

// A budget with an explicit total marker applies to this batch. A price inside
// a group is left intact for the per-cup recognizer. Never round to whole yuan.
function budgets(value) {
  let text = value
  let limit = null
  let bad = /[0-9]+\.[0-9]{3,}|[-−负]\d+|\d+(?:元|块|杯)半|[券折]后|含优惠|预算.*(?:以上|至少|不低于)|\d+元?\d+角/.test(value)
  let each = ''
  function record(operator, number) {
    let fen = Math.round(Number(number) * 100)
    if (/^(?:少于|低于|不到)$/.test(operator)) fen--
    if (limit !== null && limit !== fen) bad = true
    if (!Number.isSafeInteger(fen) || fen < 0) bad = true
    limit = fen
    return ''
  }
  const max = '(不超过|不要超过|不要超|不能超过|不超出|至多|最多|不高于|控制在|不超|少于|低于|不到|只有|是|为|在)?'
  text = text.replace(new RegExp('(?:每杯|单杯)(?:预算|价格)?' + max + MONEY + '(?:以内|以下|之内|封顶)?','g'), (m, op, n) => {
    const bound = (op || '不超过') + n + '元'
    if (each && each !== bound) bad = true
    each = bound
    return ''
  })
  const total = new RegExp('(?:总共|合计|总计|一共|总价|总金额|整单|总预算|预算|全单|共计|加起来|总的)(?:预算|金额|价格)?' +
    max + MONEY + '(?![\\d.杯])(?:以内|以下|之内|封顶|左右)?','g')
  text = text.replace(total, (m,op,n) => record(op,n))
  const tail = new RegExp('(?:^|，)' + max + MONEY + '(?:以内|以下|之内|封顶)?(?=，|$)','g')
  text = text.replace(tail, (m,op,n) => record(op,n))
  text = text.replace(new RegExp('(不超过|不超|最多|至多|少于|低于)' + MONEY + '(?:以内|以下|之内|封顶)?$'), (m,op,n) => record(op,n))
  text = text.replace(new RegExp(MONEY + '(?:以内|以下|之内|封顶)$'), (m,n) => record('',n))
  if (/预算|封顶|总价|合计|总共|^共计|一共|至少\d+杯|以上|剩余|左右/.test(text)) bad = true
  return { text, limit, each, bad }
}

function splitOrder(value, each) {
  const shared = each ? [each] : []
  const text = value.replace(/，?(?:全部|全都|全要|都要|都做|每杯都|统一|都)(?:要|做成|选|是|为)?([^，]+)/g, (m,spec) => {
    shared.push(spec)
    return ''
  }).replace(/^，+|，+$/g,'')
  if (shared.some(s => !/^(?:不超过\d+(?:\.\d+)?元|(?:少于|低于|不超|最多|至多)\d+(?:\.\d+)?元|(?:不要牛奶|不加奶|不加牛奶|无咖啡因|不要咖啡因|热的?|冰的?|热饮|冰饮|标准糖|正常糖|少糖|微糖|无糖|不加糖|不放糖|不要糖)+)$/.test(s))) return []
  const distribute = text.match(/^(.+?)各(?:来|要)?(\d+)杯$/)
  if (distribute) {
    const names = distribute[1].split(/和|跟|与|以及|，/)
    if (names.length < 2 || names.some(s => s.includes('杯'))) return []
    return names.map(s => ({ qty: Number(distribute[2]), phrase: [s].concat(shared).join('，') }))
  }
  const marks = []
  let match
  EXPLICIT_QTY.lastIndex = 0
  while ((match = EXPLICIT_QTY.exec(text))) {
    marks.push({ start: match.index, end: EXPLICIT_QTY.lastIndex, qty: Number(match[1]) })
  }
  if (!marks.length) return []
  // For explicit suffix syntax keep the modifiers after each cup count with
  // that group, e.g. “生椰拿铁一杯少糖，冰美式两杯无糖”.
  const segments = text.split(/，|以及|再来|和|跟|与/).filter(Boolean)
  if (marks.length > 1 && segments.length === marks.length &&
      segments.every(s => (s.match(/\d+杯/g) || []).length === 1 && KIND.test(s))) {
    return segments.map((s,i) => ({ qty: marks[i].qty, phrase: [s.replace(/\d+杯/,'')].concat(shared).join('，') }))
  }
  const head = text.slice(0,marks[0].start)
  const suffix = KIND.test(head)
  const parts = []
  for (let i = 0; i < marks.length; i++) {
    const current = marks[i]
    let phrase = suffix
      ? text.slice(i ? marks[i-1].end : 0, current.start)
      : text.slice(current.end, i+1 < marks.length ? marks[i+1].start : text.length)
    if (suffix && i === marks.length-1) {
      const tail = text.slice(current.end)
      if (KIND.test(tail)) return []
      phrase += tail
    }
    if (!suffix && !i && !/^(?:请|想|我|帮|给|们|来|要|加|再|订|买|点|麻烦|一下|下单|带|打包|喝|，)*$/.test(head)) {
      // Preserve modifiers spoken before the first quantity, don't discard them.
      phrase = head + '，' + phrase
    }
    phrase = phrase.replace(/^(?:，|再来|再要|再加|还有|另外|加上|以及|和|跟|与|来|加)+/, '')
      .replace(/(?:，|再来|再要|再加|还有|另外|加上|以及|和|跟|与|来|加)+$/, '')
    if (!phrase || phrase.includes('杯') || !KIND.test(phrase)) return []
    parts.push({ qty: current.qty, phrase: [phrase].concat(shared).join('，') })
  }
  return parts
}

function candidates(phrase, qty, products) {
  let text = phrase.replace(/不想要冰的|不要冰的|不喝冰的/g,'热的')
    .replace(/(?:不想要|不要|不喝)热的/g,'冰的')
    .replace(/(不要|不喝|不加|不含)乳制品/g,'不要牛奶')
  if (/(?:不要|不想要|不喝|换掉|取消)(?:一|这|该)?(?:生椰拿铁|冰美式|经典拿铁|蜜桃乌龙茶|草莓鲜牛乳|海盐焦糖拿铁|橙香冰美式|抹茶燕麦拿铁|黑糖燕麦拿铁)/.test(text)) return []
  // Mask longer names first. “橙香冰美式” is one drink, not two names.
  let left = text
  const named = []
  NAMES.forEach(p => {
    if (left.includes(p.name)) {
      named.push(p)
      left = left.replace(p.name, '〇')
    }
  })
  if (named.length > 1 || (named.length && left.includes(named[0].name))) return []
  if (/或者|还是|都行|均可|随便|其中|任选|可能|大概|换成|改为|改成|不要了|多来|不同|分别|各|大杯|小杯|中杯|加浓|双份|特浓|少奶|换奶|加料|多奶|去奶泡|去糖浆|冷热/.test(text)) return []
  if (/(?:和|以及|再来|再加|另加|还有|，)(?:来|要|加)?(?:一份|一瓶|一壶|个|杯|蛋糕|面包|三明治|贝果|茶叶蛋|水|甜点|饼干|点心|奶茶|拿铁|美式|咖啡|果茶|茶饮)/.test(text)) return []
  if (/奶茶|柠檬茶|可乐|果汁|奶昔|卡布奇诺|摩卡|馥芮白|奶盖|气泡水|可可|巧克力|柠檬水|可颂|咖啡豆|橙汁|红茶|奶绿|布丁|蛋糕|三明治|矿泉水|珍珠|酸奶/.test(text)) return []
  if (/冷萃|厚乳|手冲|星冰乐|冰沙|香草|榛果|榛子|开心果|玫瑰|桂花|焦糖玛奇朵|柚子|茉莉|西瓜|蓝莓|芒果|抹茶美式|罗布斯塔|阿拉比卡|意式浓缩|澳白|某某|未知/.test(text)) return []
  if (/去冰|常温|多冰|少冰|半糖|分糖|不加冰|免冰|正常冰|全冰|热量|减脂|无乳糖|换成|脱脂|无脂|不含乳糖|低脂|纯素/.test(text)) return []
  if (/\d+(?:元|块)\d+|(?:和|再来|另加|还有|另外|再加)(?:一|两|二|三|四|五|六|七|八|九|十)?(?:个|份|瓶|壶|盒)|\d+(?:个|份|瓶|壶|盒)/.test(text)) return []
  const heat = /热|暖胃|暖和/.test(text)
  if (heat && /冰|冷饮/.test(text)) return []
  if (heat) text += '，热的'
  if (/无奶|免奶|不能有奶|不能加奶/.test(text)) text += '，不要牛奶'
  if (/不含咖啡因|咖啡因敏感|不能有咖啡因|无咖啡因/.test(text)) text += '，无咖啡因'
  if (/不要咖啡因|无咖啡因|不含咖啡因/.test(text) && /提神|醒脑/.test(text)) return []
  if (!KIND.test(text)) return []
  const result = []
  products.forEach(product => {
    if (!Number.isSafeInteger(product.stock) || product.stock < qty) return
    if (!Number.isSafeInteger(product.price) || product.price < 0) return
    if (named.length && named[0].id !== product.id) return
    if (/海盐/.test(text) && !product.name.includes('海盐')) return
    if (/纯黑咖啡|黑咖啡|纯美式/.test(text) && !product.tags.includes('黑咖啡')) return
    if (/有奶的|含牛乳|加牛乳|要牛乳|含牛奶|要牛奶/.test(text) &&
        !/不含牛乳|不要牛乳|不含牛奶|不要牛奶/.test(text) && !product.milk) return
    if (/奶咖/.test(text) && /美式/.test(product.name)) return
    // A single-SKU call exposes all eligible alternatives, including those that
    // would have been hidden by the public recommender's top-three truncation.
    const hit = recommend(text, [product]).matches[0]
    if (!hit || !product.temps.includes(hit.temp) || !product.sugars.includes(hit.sugar)) return
    result.push({
      id: product.id, qty, temp: hit.temp, sugar: hit.sugar, reason: hit.reason,
      amount: product.price * qty, score: Math.round(hit.score * 1000) * qty,
      stock: product.stock, inferred: !named.length || !/冰|热/.test(text) ||
        !/无糖|少糖|标准糖|不加糖|零糖|正常糖|微糖|全糖/.test(text)
    })
  })
  return result.sort((a,b) => b.score - a.score || a.amount - b.amount || (a.id < b.id ? -1 : 1))
}

// Branch and bound over request groups. Optimistic score and cost suffixes
// ignore shared stock. This makes them safe bounds for pruning, not estimates
// of an attainable order. If exhausted, decline rather than call a partial best optimal.
function bestBasket(groups, ceiling) {
  const min = [0], max = [0]
  for (let i = groups.length-1; i >= 0; i--) {
    min.unshift(min[0] + Math.min.apply(null, groups[i].map(c => c.amount)))
    max.unshift(max[0] + groups[i][0].score)
  }
  let visited = 0
  let best = null
  const chosen = []
  const demand = Object.create(null)
  function visit(i, amount, score) {
    if (++visited > SEARCH_LIMIT) return
    if (amount + min[i] > ceiling) return
    if (best && (score + max[i] < best.score || (score + max[i] === best.score && amount + min[i] >= best.amount))) return
    if (i === groups.length) {
      best = { amount, score, picks: chosen.slice() }
      return
    }
    for (const option of groups[i]) {
      if (visited > SEARCH_LIMIT) return
      const previous = demand[option.id] || 0
      if (previous + option.qty > option.stock) continue
      demand[option.id] = previous + option.qty
      chosen.push(option)
      visit(i+1, amount + option.amount, score + option.score)
      chosen.pop()
      demand[option.id] = previous
    }
  }
  visit(0,0,0)
  return { best, minimum: min[0], exhausted: visited > SEARCH_LIMIT }
}

function planOrder(input, products = PRODUCTS) {
  let budget = null
  function reject(message) {
    return { ok: false, message, lines: [], count: 0, subtotal: 0, budget, needsReview: true }
  }
  if (typeof input !== 'string' || !input.trim()) return reject('请说出每款的杯数和饮品，例如“一杯热生椰拿铁，两杯冰美式”。')
  if (input.length > 260) return reject('这段描述太长，请分成几次点单，避免遗漏要求。')
  if (/过敏|乳糖不耐|交叉接触|交叉污染|无过敏原/.test(input)) return reject('请先向门店确认配料及交叉接触风险，暂不生成这组饮品。')
  const value = prepare(input)
  if (/？杯|[百千万几多半更负\-−.]\d*杯|\d+杯半|上限\d+杯|第\d+杯|[0-9]+[份瓶壶个]|×|[xX]\d|(?:取消|移除|删除|退掉|改成|别点|别买|不要|不想要)\d+杯/.test(value)) {
    return reject('杯数需要明确的正整数，请按“一杯生椰拿铁，两杯冰美式”描述。')
  }
  const parsed = budgets(value)
  budget = parsed.limit
  if (parsed.bad) return reject('请明确本次加购的券前总预算，例如“总共不超过 45 元”。')
  const requests = splitOrder(parsed.text, parsed.each)
  if (!requests.length || requests.length > MAX_GROUPS) return reject('请逐款写明杯数和饮品，每次最多 8 组。例如“一杯热拿铁，一杯冰美式”。')
  if (requests.some(r => !Number.isSafeInteger(r.qty) || r.qty < 1 || r.qty > 99)) return reject('每款请输入 1 到 99 的整数杯数。')
  if (requests.reduce((sum,r) => sum + r.qty, 0) > 20) return reject('单次最多加购 20 杯，请分批点单。')
  const groups = requests.map(r => candidates(r.phrase, r.qty, products))
  const missing = groups.findIndex(group => !group.length)
  if (missing !== -1) {
    return reject('第 ' + (missing + 1) + ' 组未找到符合要求的在售饮品，请核对品名、冷热、糖度和库存。')
  }
  const result = bestBasket(groups, budget === null ? Infinity : budget)
  if (result.exhausted) return reject('可选组合过多，请为其中几杯指定品名或缩小口味范围。')
  if (!result.best) {
    if (budget !== null && result.minimum > budget) return reject('按当前条件，券前至少需要 ' + amountText(result.minimum) + '，超过本次预算。请调整饮品或预算。')
    return reject('库存和预算无法同时满足全部杯数，请调整数量或选择其他饮品。')
  }
  const lines = []
  let adjusted = false
  let needsReview = false
  result.best.picks.forEach((pick,i) => {
    const existing = lines.find(r => r.id === pick.id && r.temp === pick.temp && r.sugar === pick.sugar)
    if (existing) existing.qty += pick.qty
    else lines.push({ id: pick.id, temp: pick.temp, sugar: pick.sugar, qty: pick.qty, reason: pick.reason })
    if (pick !== groups[i][0]) adjusted = true
    if (pick.inferred) needsReview = true
  })
  if (lines.some(row => row.qty > 99)) return reject('合并后的同一规格不能超过 99 杯，请减少杯数。')
  const count = lines.reduce((sum,row) => sum + row.qty, 0)
  const message = (adjusted ? '已按预算和库存调整搭配。' : '') +
    (needsReview ? '部分品名或规格由系统推荐，请核对后加入。' : '已按你的要求配好，请确认饮品和规格。')
  return { ok:true, message, lines, count, subtotal:result.best.amount, budget, needsReview }
}

module.exports = { planOrder }

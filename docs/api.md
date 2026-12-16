# 初醒咖啡 · 本机订单 API

在项目根目录运行 `npm start`。需要 Node.js 24 或以上版本，无需安装额外软件包。访问 [http://127.0.0.1:4317/api/state](http://127.0.0.1:4317/api/state) 可查看当前门店、购物袋、优惠券、库存和订单。

此服务用于在同一台电脑上演示小程序与数据库联调。所有客户端共享一个模拟账号。顾客下单、店员操作和取消都只更新演示数据，不会联系门店、扣款或退款。

## 复现实验

保持服务运行，打开第二个 PowerShell 终端。首次启动使用全新数据库时，下面的示例会添加一杯 18 元的生椰拿铁，使用新人券后应付 13 元，再模拟一次提交超时后的重试。

```powershell
$base = 'http://127.0.0.1:4317/api'
function Submit-CoffeeAction($version, $action) {
  $data = @{ version = $version; action = $action } | ConvertTo-Json -Depth 6
  Invoke-RestMethod -Uri "$base/actions" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($data))
}
$session = Invoke-RestMethod -Uri "$base/state"
$cart = Submit-CoffeeAction $session.version @{ type = 'add'; id = '1'; qty = 1 }
$action = @{ type = 'checkout'; requestId = [guid]::NewGuid().ToString(); couponId = 'welcome' }
$order = Submit-CoffeeAction $cart.version $action
$retry = Submit-CoffeeAction $cart.version $action
$order.state.orders[0] | Select-Object id, total, pickupCode, status, simulated
$order.version -eq $retry.version
```

最后一行应输出 `True`。重复实验请使用新的演示数据库，避免已核销的新人券影响结果。用 `Ctrl+C` 停止服务，再在 PowerShell 中执行以下命令，即可独立运行一次，退出服务后这次数据会自动丢弃。

```powershell
$env:DAYBREAK_DB = ':memory:'
npm start
```

删除当前终端的该环境变量即可恢复默认文件库。

```powershell
Remove-Item Env:DAYBREAK_DB
```

## 接口约定

| 路径 | 请求 | 成功结果 |
| --- | --- | --- |
| `GET /api/state` | 无请求体 | `{ state, version }` |
| `POST /api/actions` | `{ version, action }` | `{ state, version }` |

请求体采用 UTF-8 编码的 JSON，最大 16 KiB。首次版本为 1。客户端从服务端响应中获取下次写入使用的版本号。金额均为整数分，时间为 Unix 毫秒。

| `action.type` | 字段 | 效果 |
| --- | --- | --- |
| `add` | `id` 为商品编号字符串，可选 `temp`、`sugar`、`qty` | 合并相同商品和规格，跨规格合计库存需求 |
| `batchAdd` | `requestId` 和 `lines`，每行包含 `id`、`temp`、`sugar`、`qty` | 一次加入 1 至 10 行，新增合计最多 20 杯。合并购物袋后校验本店库存，任一行失败则整批不写入 |
| `restock` | `requestId`、`storeId`、`id`、`qty` | 为店长选中的指定门店补货。单次 1 至 99 杯，补货后的单品库存最多 999 杯。顾客的自取门店和购物袋保持不变 |
| `qty` | `key` 取购物袋条目的规格键，`qty` 为整数 | 设定杯数，0 表示移除 |
| `clear` | 无 | 清空购物袋 |
| `store` | `storeId` 为 `s1` 或 `s2` | 切换门店，按目标门店库存检查整袋商品 |
| `checkout` | `requestId` 必填，可选 `couponId`、`note` | 重算价格、核销优惠券、扣库存、清空购物袋并生成订单 |
| `advance` | `orderId` | 待制作 → 制作中 → 待取餐 → 已完成，每次前进一步 |
| `cancel` | `orderId` | 仅待制作订单可取消，库存退回原门店，恢复对应优惠券 |

`requestId` 为不超过 128 字符的非空字符串。每次下单、整批加购或补货都生成新编号，超时重试应沿用原编号和原内容。备注去除首尾空白后最多 100 字符。优惠券可省略，或传空字符串、`welcome`、`pair`。服务器覆盖客户端传入的 `now`，不接受客户端指定价格、总额、库存或订单状态。

### 批量加购与补货

先读取当前版本。以下两条请求按顺序在全新数据库执行，若已操作过购物袋，请使用实际版本号和需要补货的门店。商品和门店编号都用字符串。批量加购只接收下列四个行字段，展示用的名称、价格和小计应保留在界面层。

```json
{
  "version": 1,
  "action": {
    "type": "batchAdd",
    "requestId": "basket-1001",
    "lines": [
      { "id": "1", "temp": "冰", "sugar": "少糖", "qty": 2 },
      { "id": "5", "temp": "冰", "sugar": "无糖", "qty": 1 }
    ]
  }
}
```

```json
{
  "version": 2,
  "action": {
    "type": "restock",
    "requestId": "stock-1002",
    "storeId": "s1",
    "id": "1",
    "qty": 3
  }
}
```

加购不预扣库存。首次补货后，生椰拿铁库存由 12 杯变为 15 杯。`state.stockLog[0]` 记录最新一笔补货，字段为 `id`、`storeId`、`qty`、`before`、`after`、`at` 和 `requestId`。重发任一原始请求会返回最新版本 3，购物袋和库存保持不变。若换了门店或订单已结算，原请求的重试也不会再次执行。

店长选择的门店可以与顾客自取门店不同。例如，顾客在 `s1` 选购时，店长为 `s2` 补货，系统只修改 `stockByStore.s2` 并追加补货记录。顾客视图的 `stock` 保持为 `s1` 的库存，顾客切换至 `s2` 时才看到新库存。

批量加购按行顺序及每行的四个业务字段核对重试内容，字段书写顺序不影响重复判断。补货核对门店、商品和数量。时间戳不参与判断。离线模式调用共享业务函数时由客户端提供 `now`，接口模式统一使用服务端时间。

## 失败与恢复

错误体统一为 `{ "error": "中文提示" }`。

| 状态码 | 原因 | 调用方处理 |
| --- | --- | --- |
| 400 | 非法字段、库存不足、优惠券不可用或状态流转不合法 | 提示用户修改选择并重新确认 |
| 409 | 数据版本过旧，或同一个请求编号被用于不同操作或内容 | 读取最新状态，核对订单、库存和购物袋，重新确认后再提交新操作 |
| 413 / 415 | 数据过大或媒体类型不符 | 缩减请求，使用 `application/json` |
| 500 / 503 | 内部错误或数据库忙 | 刷新状态，必要时用原请求编号重试下单 |

小程序开发环境可以用 `wx.request` 访问本机接口。请求成功回调仍需判断 `res.statusCode`，网络超时也不意味着订单未写入。真机的 `127.0.0.1` 指向手机本身，无法用这个地址访问电脑。

## 事务边界

`server/store.js` 通过 `BEGIN IMMEDIATE` 获取 SQLite 写锁，在同一事务中读取版本、查重、调用共享业务逻辑、保存购物状态、追加操作记录和写入下单回执。写入快照时通过 `WHERE version = ?` 再校验一次。任何步骤失败都会回滚。

- `workspace` 保存一个演示账号的状态快照和版本号。
- `receipts` 按请求编号唯一索引。相同编号和相同备注、优惠券的重试会直接返回当前状态和版本，不重复扣库存。订单已取消或购物袋有新商品时也适用。回执只比较备注和券，客户端必须为新订单生成新编号。
- `effects` 记录批量加购和补货的请求编号、类型、内容签名与审计版本。写入前在同一事务内同时查询两张回执表，禁止跨操作复用编号。旧版数据库首次打开时会自动新增此表，原订单和回执原样保留。旧版快照中缺失的 `stockLog` 和 `batchReceipts` 按空数组处理。
- `audit` 逐版本记录服务端时间、操作类型及关联订单编号。数据库触发器拒绝普通更新和删除。该表用于本机调试，不提供独立的防篡改保证。

`node --test tests/server.test.js tests/server-effects.test.js` 在独立临时数据库中测试并发冲突、请求重放、重启恢复、旧库升级、参数校验和事务回滚。回滚测试在写入订单或补货回执前主动触发数据库错误，再核对购物状态与审计版本均未变化。

## 适用范围

默认数据库位于 `.data/daybreak.sqlite`。用 `DAYBREAK_DB` 指定独立数据库文件，或用 `PORT` 修改监听端口。服务只监听 `127.0.0.1`，不托管静态资源。当前服务使用单账号状态快照，适合本地开发和小规模联调。正式商用还需补充账号与门店权限、真实支付结果核验、逐商品库存事务、订单分页及运维监控。

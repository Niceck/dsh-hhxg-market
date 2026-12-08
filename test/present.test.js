/**
 * presentationMeta 投影（lib/present.js）：从 execute 返回的同一份文本解析出桌面卡片结构；
 * 解析不出 / 非成功信封一律返回 null（DSH snapshotProjection 拒收 undefined），且永不抛错。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import { PRESENTATION_SCHEMA, REALTIME_KIND, realtimePresentation } from '../lib/present.js'

async function loadSnapshotJsonValue() {
  for (const base of [undefined, [path.join(os.homedir(), '.dsh/profiles/node_modules')]]) {
    try {
      const req = createRequire(import.meta.url)
      const resolved = base ? req.resolve('@deepseek-ai/dsh-session', { paths: base }) : req.resolve('@deepseek-ai/dsh-session')
      const mod = await import(pathToFileURL(resolved).href)
      if (typeof mod?.snapshotJsonValue === 'function') return mod.snapshotJsonValue
    } catch {
      // ignore and fall back
    }
  }
  return null
}

const snapshotJsonValue = await loadSnapshotJsonValue()
const assertLossless = (meta, label = '') => {
  assert.notEqual(meta, undefined, `${label} 不得返回 undefined（DSH snapshotProjection 会抛 ToolOutputError）`)
  if (snapshotJsonValue) {
    assert.notEqual(snapshotJsonValue(meta), undefined, `${label} 必须通过真实 dsh-session snapshotJsonValue`)
  }
}

const FRAME = { status: 'live', status_text: '盘中实时（约 1 分钟一帧）', trade_date: '20261027', updated_at: '2026-10-27 10:10:01', frame_id: 'x' }
const envelope = (data) => JSON.stringify({ data, meta: { source: 'query_service' } })

test('quotes：代码 / 名称 + 行情列成表，带状态徽标与 note', () => {
  const meta = realtimePresentation(
    { view: 'quotes', codes: ['600519'] },
    envelope({
      frame: FRAME,
      items: [{ 股票代码: '600519.SH', 股票名称: '贵州茅台', quote: { 最新价: 1355.9, 涨跌幅: 0.44, 量比: 0.9, '成交额(千元)': 520000, 涨停状态: '', 连板高度: 0 } }],
      note: '价格为盘中最新价',
    }),
  )
  assert.equal(meta.schema, PRESENTATION_SCHEMA)
  assert.equal(meta.kind, REALTIME_KIND)
  assert.equal(meta.view, 'quotes')
  assert.deepEqual(meta.frame, {
    status: 'live',
    status_text: FRAME.status_text,
    trade_date: '20261027',
    updated_at: FRAME.updated_at,
    is_live: null, // 服务端没给 is_live 时为 null，不猜
    effective_status: 'live',
    label: '盘中实时｜帧交易日 2026-10-27｜采集 2026-10-27 10:10',
  })
  assert.deepEqual(meta.columns, ['代码', '名称', '最新价', '涨跌幅', '量比', '成交额(千元)', '涨停状态', '连板高度'])
  assert.deepEqual(meta.rows, [['600519.SH', '贵州茅台', 1355.9, 0.44, 0.9, 520000, '', 0]])
  assert.equal(meta.truncated, false)
  assert.equal(meta.note, '价格为盘中最新价')
})

test('screen：按返回的 fields 列出；market：宽度键值 + 各池只数；fields：分组统计', () => {
  const screen = realtimePresentation(
    { view: 'screen' },
    envelope({ frame: FRAME, total: 37, fields: ['涨跌幅', '量比'], rows: [{ 股票代码: '000001.SZ', 股票名称: '平安银行', 涨跌幅: 6.2, 量比: 2.4 }] }),
  )
  assert.equal(screen.title, '全市场筛选（命中 37）')
  assert.deepEqual(screen.rows, [['000001.SZ', '平安银行', 6.2, 2.4]])

  const market = realtimePresentation(
    { view: 'market' },
    envelope({ frame: FRAME, breadth: { 上涨家数: 3000, 炸板率: 50.5, 嵌套: { a: 1 } }, limit_pool: { 涨停池: { total: 61, items: [] }, 跌停池: { total: 2, items: [] } } }),
  )
  assert.deepEqual(market.columns, ['指标', '值'])
  assert.deepEqual(market.rows, [['上涨家数', 3000], ['炸板率', 50.5], ['涨停池（只）', 61], ['跌停池（只）', 2]])

  const fields = realtimePresentation({ view: 'fields' }, envelope({
    frame: FRAME,
    groups: { quote: ['最新价', '涨跌幅'], daily: ['MA5'] },
    auction: { fields: ['竞价价', '竞价涨幅(%)', '竞价额(千元)'] },
  }))
  assert.deepEqual(fields.rows, [
    ['quote', 2, '最新价、涨跌幅'],
    ['daily', 1, 'MA5'],
    ['auction（集合竞价）', 3, '竞价价、竞价涨幅(%)、竞价额(千元)'],
  ])
  assertLossless(screen, 'screen')
  assertLossless(market, 'market')
  assertLossless(fields, 'fields')
})

test('kline：只放第一只的尾部 + 今日未收盘行；多只与更长序列标 truncated', () => {
  const rows = Array.from({ length: 120 }, (_v, i) => [`202610${String(i).padStart(2, '0')}`, 1, 2, 0.5, 1.5, 100, 1000])
  const meta = realtimePresentation(
    { view: 'kline', codes: ['600519', '000001'] },
    envelope({
      frame: FRAME,
      columns: ['date', 'open', 'high', 'low', 'close', 'volume', 'amount'],
      items: [
        { 股票代码: '600519.SH', 股票名称: '贵州茅台', rows, live: { bar: ['20261027', 1, 2, 0.5, 1.6, 50, 500], partial: true, comparable: true } },
        { 股票代码: '000001.SZ', rows: rows.slice(0, 3), live: null },
      ],
    }),
  )
  assert.equal(meta.title, '日 K 600519.SH 贵州茅台（另 1 只见文本）')
  assert.equal(meta.rows.length, 50)
  assert.deepEqual(meta.rows.at(-1), ['20261027 帧K·未收盘', 1, 2, 0.5, 1.6, 50, 500])
  assert.equal(meta.rows[0][0], rows.at(-49)[0])
  assert.equal(meta.truncated, true)
})

test('非成功信封 / 业务性答复 / 未知 view / 竞价 / 坏 JSON → null（非 undefined），且过 snapshotJsonValue 不抛', () => {
  for (const [args, text, why] of [
    [{ view: 'quotes' }, '需要 Max：说明（REALTIME_MAX_REQUIRED）', '业务答复'],
    [{ view: 'screen' }, '参数有误：filters 最多 8 条（INVALID_ARG）', '预检拒绝'],
    [{ view: 'quotes' }, '{"error":"x"}', '没有 data'],
    [{ view: 'ticks' }, envelope({ frame: FRAME }), '未知 view'],
    [{ view: 'auction' }, envelope({ auction: { status: 'today', trade_date: '20261208' }, rows: [] }), '竞价首版走文本'],
    [{ view: 'quotes' }, '{not json', '坏 JSON'],
    [undefined, envelope({}), '缺 args'],
    [{ view: 'quotes' }, 42, '非字符串'],
  ]) {
    const meta = realtimePresentation(args, text)
    assert.equal(meta, null, why)
    assertLossless(meta, why)
  }
  // market 显式点名扩展块（ladder / trend / sectors_all）时回退 null，展示完整原文；常规 / 默认仍出卡
  const mkt = envelope({ frame: FRAME, breadth: { 上涨家数: 3000 } })
  for (const blk of ['ladder', 'trend', 'sectors_all']) {
    assert.equal(realtimePresentation({ view: 'market', include: [blk] }, mkt), null, `market include=${blk}`)
  }
  assert.ok(realtimePresentation({ view: 'market', include: ['pools', 'indices'] }, mkt)?.schema === PRESENTATION_SCHEMA)
  // 字段形态异常也不抛：items 不是数组、quote 不是对象
  const weird = realtimePresentation({ view: 'quotes' }, envelope({ frame: 'nope', items: { a: 1 } }))
  assert.deepEqual(weird.rows, [])
  assert.equal(weird.frame, null)
  assertLossless(weird, 'weird')
})

test('原始 JSON 文本含 -0 / -0.0 时单元格归一化为 +0，保留普通负数与 null，整份 meta 通过真实 snapshotJsonValue', () => {
  // 手写原始 JSON 文本（不能经 JSON.stringify，否则 stringify 会先把 -0 洗成 0）
  const rawScreen =
    '{"data":{"frame":{"status":"live","trade_date":"20261208","updated_at":"2026-12-08 10:00:00"},' +
    '"total":2,"fields":["涨跌幅","MACD_HIST","普通负","缺列"],' +
    '"rows":[{"股票代码":"000001.SZ","股票名称":"平安银行","涨跌幅":-0.0,"MACD_HIST":-0,"普通负":-1.25,"缺列":null},' +
    '{"股票代码":"600519.SH","股票名称":"贵州茅台","涨跌幅":0,"MACD_HIST":0.12,"普通负":-0.01}]}}'
  const meta = realtimePresentation({ view: 'screen' }, rawScreen)
  assert.ok(meta && typeof meta === 'object')
  assert.equal(meta.rows[0][2], 0)
  assert.equal(Object.is(meta.rows[0][2], -0), false, '涨跌幅 -0.0 必须归一为 +0')
  assert.equal(meta.rows[0][3], 0)
  assert.equal(Object.is(meta.rows[0][3], -0), false, 'MACD_HIST -0 必须归一为 +0')
  assert.equal(meta.rows[0][4], -1.25, '普通负数保留')
  assert.equal(meta.rows[0][5], null, 'null 保留')
  assert.equal(meta.rows[1][5], null, '缺列归 null')
  assertLossless(meta, 'screen with -0.0')
})

test('体积上限：screen 行 ≤100（随服务端 limit 上限）、其余视图行 ≤50、列 ≤12、单元格截断，布尔 / 非有限数归一', () => {
  const fields = Array.from({ length: 20 }, (_v, i) => `f${i}`)
  const row = Object.fromEntries(fields.map((f, i) => [f, i === 0 ? 'x'.repeat(100) : i === 1 ? true : i === 2 ? Infinity : i]))
  const rows = Array.from({ length: 120 }, (_v, i) => ({ 股票代码: `00000${i}`, 股票名称: 'n', ...row }))
  const meta = realtimePresentation({ view: 'screen' }, envelope({ frame: FRAME, fields, rows }))
  assert.equal(meta.columns.length, 12)
  assert.equal(meta.rows.length, 100)
  assert.equal(meta.truncated, true)
  const exact = realtimePresentation({ view: 'screen' }, envelope({ frame: FRAME, fields: fields.slice(0, 3), rows: rows.slice(0, 100) }))
  assert.equal(exact.rows.length, 100)
  assert.equal(exact.truncated, false, '恰好 100 行不算截断')
  const quotes = realtimePresentation({ view: 'quotes' }, envelope({ frame: FRAME, items: Array.from({ length: 60 }, (_v, i) => ({ 股票代码: `${i}`, 股票名称: 'n', quote: { 最新价: 1 } })) }))
  assert.equal(quotes.rows.length, 50, '其余视图仍是 50')
  assert.equal(quotes.truncated, true)
  assert.equal(meta.rows[0][2].length, 40)
  assert.ok(meta.rows[0][2].endsWith('…'))
  assert.equal(meta.rows[0][3], '是')
  assert.equal(meta.rows[0][4], null)
  // meta 必须是无损 JSON（宿主 snapshotProjection 要求）
  assert.deepEqual(JSON.parse(JSON.stringify(meta)), meta)
  assertLossless(meta, 'screen cap')
  assertLossless(quotes, 'quotes cap')
})

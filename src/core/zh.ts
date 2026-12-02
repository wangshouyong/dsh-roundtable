/**
 * 中文词法层：把"中文文本里可机械比较的量"抽出来（否定 / 时间 / 更正 / 指代 / 推测）。
 *
 * 来源：memory-kernel 的 memory_kernel/zh.py（Apache-2.0，作者自有代码，已获准移植）。
 * 本文件是逐条对齐的 TypeScript 移植：规则表、归一化口径、精度包含关系与 Python 版一致，
 * 测试见 test/zh.test.ts（含 Python 版锁死的两条不变量：停用词表不含否定词、时间用精度包含）。
 *
 * 全部纯函数 + 封闭常量表：无 IO、无模型、无随机、无时钟，同一输入永远同一输出。
 */
import type { EvidenceRef } from './evidence.ts'

export const ZH_VERSION = 'zh-v1'

// ---------------------------------------------------------------------------
// 1. CJK 判定
// ---------------------------------------------------------------------------

const CJK_RANGES: readonly (readonly [number, number])[] = [
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xf900, 0xfaff],
  [0x20000, 0x2a6df],
  [0x2a700, 0x2ebef],
  [0x30000, 0x323af],
]

function isCjkChar(cp: number): boolean {
  for (const [lo, hi] of CJK_RANGES) {
    if (cp >= lo && cp <= hi) return true
  }
  return false
}

/** 文本是否含至少一个汉字。空串 / 纯 ASCII / 纯标点 → false。 */
export function hasCjk(text: string): boolean {
  for (const ch of text) {
    if (isCjkChar(ch.codePointAt(0) ?? 0)) return true
  }
  return false
}

/** 汉字数 / 非空白字符数。空串或全空白 → 0；分母不含空白，标点算分母。 */
export function cjkRatio(text: string): number {
  let total = 0
  let cjk = 0
  for (const ch of text) {
    if (/\s/.test(ch)) continue
    total += 1
    if (isCjkChar(ch.codePointAt(0) ?? 0)) cjk += 1
  }
  return total === 0 ? 0 : cjk / total
}

// ---------------------------------------------------------------------------
// 2. 确定性切分：连续汉字段 → 字符 bigram（长度 1 取 unigram）；ASCII 段小写原样
// ---------------------------------------------------------------------------

/**
 * 确定性切分：返回**原文出现顺序**的 token 列表（允许重复，不去停用词）。
 *
 * 不做停用词过滤（那是调用方的事），也不去重——去重会丢掉"同一个词出现几次"的信息。
 */
export function zhTokens(text: string): string[] {
  const out: string[] = []
  const chars = Array.from(text)
  let i = 0
  while (i < chars.length) {
    const ch = chars[i] as string
    if (isCjkChar(ch.codePointAt(0) ?? 0)) {
      let j = i + 1
      while (j < chars.length && isCjkChar((chars[j] as string).codePointAt(0) ?? 0)) j += 1
      const run = chars.slice(i, j).join('')
      if (run.length === 1) {
        out.push(run)
      } else {
        const runChars = Array.from(run)
        for (let k = 0; k + 1 < runChars.length; k += 1) {
          out.push(`${runChars[k]}${runChars[k + 1]}`)
        }
      }
      i = j
      continue
    }
    if (/[A-Za-z0-9]/.test(ch)) {
      let j = i + 1
      while (j < chars.length && /[A-Za-z0-9]/.test(chars[j] as string)) j += 1
      out.push(chars.slice(i, j).join('').toLowerCase())
      i = j
      continue
    }
    i += 1
  }
  return out
}

// ---------------------------------------------------------------------------
// 3. 停用词表（只收 1~2 字虚词；**绝不含否定词**）
// ---------------------------------------------------------------------------

const ZH_STOP_1 = `
的 了 是 在 我 你 他 她 它 这 那 和 与 就 也 都 很 还 又 会 能 要 有 吧 呢 啊 吗 着 过
而 且 或 之 但 却 被 把 给 让 使 由 从 向 对 为 以 及 等 个 些 您 其 此 亦 乃 则 于 啦
呀 哦 嗯 哈 嘛 呵 呜 哎 唉 耶 哇
`

const ZH_STOP_2 = `
我们 你们 他们 她们 它们 咱们 大家 自己 我的 你的 他的 她的 它的 这个 那个 这些 那些
这里 那里 这样 那样 这种 那种 这么 那么 怎样 什么 怎么 为啥 因为 所以 但是 可是 然后
而且 或者 还是 就是 也是 都是 只是 而是 于是 因此 已经 正在 可以 应该 如果 虽然 即使
尽管 由于 对于 关于 按照 根据 一样 一起 一直 一般 时候 一个 一会 有点 有些 有的 每个 各个
之类 等等 上面 下面 里面 外面 前面 后面 中间 左右 附近 什么 这样
`

/** 停用词：只收 1~2 字虚词。**绝不含否定词**——否定词混进来会在分词阶段被静默抹掉。 */
export const ZH_STOP: ReadonlySet<string> = new Set(`${ZH_STOP_1} ${ZH_STOP_2}`.split(/\s+/).filter(Boolean))

// ---------------------------------------------------------------------------
// 4. 中文否定（标记表 + 有限豁免）
// ---------------------------------------------------------------------------

const NEG_RE = new RegExp(
  [
    '没有|从未|不曾|并非|并不|绝不|不是|不用|毫无',
    '没',
    '未(?!来|知)',
    '无(?!论|线)',
    '(?<![特区分性级别告派识差个类分话道])别(?!人|墅|致|扭|的|处|名|样|国|具)',
    '甭',
  ].join('|'),
)

/** 整体不是否定的固定说法，先遮掉。 */
const NEG_EXEMPT: readonly string[] = ['没问题', '没毛病', '没事儿']

export const ZH_NEGATION_MARKERS: readonly string[] = [
  '没有', '从未', '不曾', '并非', '并不', '绝不', '不是', '不用', '毫无',
  '没', '未', '无', '别', '甭',
]

/**
 * 是否含中文否定。确定性；命中任一标记即 true。
 *
 * 会命中词内假阳性——豁免表是封闭的，未收录的同形词按否定处理（方向更严，不会漏成假接受）。
 */
export function zhNegated(text: string): boolean {
  let t = text
  for (const ex of NEG_EXEMPT) {
    if (t.includes(ex)) t = t.split(ex).join('\u0000'.repeat(ex.length))
  }
  return NEG_RE.test(t)
}

/**
 * 裸“不”的封闭豁免：这些词里的“不”不是否定，遮掉再判。
 *
 * 顺序无关，但必须**长的在前**（"不得不"/"不能不"/"不好意思" 先遮，避免被 "不" 单独命中）。
 */
const BU_EXEMPT: readonly string[] = [
  '不得不', '不能不', '不好意思', '不得了',
  '不错', '差不多', '不仅', '不但', '不少', '不久', '不断', '不同',
  '不过', '不管', '不论', '不如', '不锈钢',
]

/**
 * 扩展否定：在原版标记表之外补**裸“不”**（带封闭豁免）。
 *
 * 为什么单开一个函数：原版 `zhNegated` 与 Python 版逐条对拍，不能动；
 * 但 `不能跑测试` 这类翻转原版抓不到（方向是假接受）。扩展口径是我们自己的，
 * 只给判定层用（claim-check），并在测试里单独锁住豁免表。
 */
export function zhNegatedExt(text: string): boolean {
  if (zhNegated(text)) return true
  let t = text
  for (const ex of BU_EXEMPT) {
    if (t.includes(ex)) t = t.split(ex).join('\u0000'.repeat(ex.length))
  }
  return t.includes('不')
}

// ---------------------------------------------------------------------------
// 5. 时间词归一化（精度可包含）
// ---------------------------------------------------------------------------

const WEEKDAY_MAP: Record<string, string> = {
  一: '一', 二: '二', 三: '三', 四: '四', 五: '五', 六: '六', 日: '日', 天: '日',
}
const WEEKDAY_CLASS = '一二三四五六日天'

function daysInMonth(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return days[month - 1] ?? 0
}

/** 校验并规范化绝对日期；非法日历日返回 undefined（宁可漏也不编）。 */
function canonPoint(y: number, mo: number, d: number): string | undefined {
  if (mo < 1 || mo > 12) return undefined
  if (d < 1 || d > daysInMonth(y, mo)) return undefined
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function canonMonth(y: number, mo: number): string | undefined {
  if (mo < 1 || mo > 12) return undefined
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}`
}

type Canon = (m: RegExpMatchArray) => string[]

const RULES: readonly (readonly [RegExp, Canon])[] = [
  [/([0-9]{4})[-/]([0-9]{1,2})[-/]([0-9]{1,2})/gu, (m) => {
    const s = canonPoint(Number(m[1]), Number(m[2]), Number(m[3]))
    return s === undefined ? [] : [s]
  }],
  [/([0-9]{4})\s*年\s*([0-9]{1,2})\s*月\s*([0-9]{1,2})\s*[日号]/gu, (m) => {
    const s = canonPoint(Number(m[1]), Number(m[2]), Number(m[3]))
    return s === undefined ? [] : [s]
  }],
  [/([0-9]{4})\s*年\s*([0-9]{1,2})\s*月/gu, (m) => {
    const s = canonMonth(Number(m[1]), Number(m[2]))
    return s === undefined ? [] : [s]
  }],
  [/([0-9]{4})\s*年/gu, (m) => [String(Number(m[1])).padStart(4, '0')]],
  [/([0-9]{1,3})\s*个?\s*月\s*([后前])/gu, (m) => [`${Number(m[1])}个月${m[2]}`]],
  [/([0-9]{1,2})\s*月\s*([0-9]{1,2})\s*[日号]/gu, (m) => {
    const mo = Number(m[1])
    const d = Number(m[2])
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return []
    return [`${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`]
  }],
  [/([0-9]{1,2})\s*月/gu, (m) => {
    const mo = Number(m[1])
    return mo >= 1 && mo <= 12 ? [String(mo).padStart(2, '0')] : []
  }],
  [/([0-9]{1,2})\s*天\s*([后前])/gu, (m) => [`${Number(m[1])}天${m[2]}`]],
  [/([0-9]{1,2})\s*个?\s*(?:周|星期|礼拜)\s*([后前])/gu, (m) => [`${Number(m[1])}周${m[2]}`]],
  [/([0-9]{1,2})\s*[点時时](?:\s*([0-9]{1,2})\s*分)?/gu, (m) => {
    const h = Number(m[1])
    const mi = m[2] === undefined ? 0 : Number(m[2])
    if (!(h >= 0 && h <= 24 && mi >= 0 && mi <= 59)) return []
    return [`${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`]
  }],
  [/大前天|大后天|前天|后天|昨天|今天|明天|今晚|明晚|昨儿|今儿/gu, (m) => [m[0]]],
  [new RegExp(`(上|下|本|这)\\s*个?\\s*(?:周|星期|礼拜)\\s*([${WEEKDAY_CLASS}])?`, 'gu'), (m) => {
    const prefix = m[1] === '这' ? '本' : (m[1] as string)
    const wd = m[2]
    return wd === undefined ? [`${prefix}周`] : [`${prefix}周${WEEKDAY_MAP[wd] ?? wd}`]
  }],
  [new RegExp(`(?:周|星期|礼拜)\\s*([${WEEKDAY_CLASS}])`, 'gu'), (m) => [`周${WEEKDAY_MAP[m[1] as string] ?? m[1]}`]],
  [/(上|下|这|本|当)\s*个?\s*月/gu, (m) => {
    const prefix = m[1] === '这' || m[1] === '当' ? '本' : (m[1] as string)
    if (prefix === '本') return ['本月']
    return [prefix === '上' ? '上个月' : '下个月']
  }],
  [/去年|今年|明年|前年|后年/gu, (m) => [m[0]]],
  [/早上|上午|中午|下午|晚上|夜里|凌晨|傍晚|半夜|清晨|深夜/gu, (m) => [m[0]]],
]

/**
 * 抽取并归一化时间词，返回可比较的规范串集合（空集 = 未提取到时间项）。
 *
 * 非法日历日期（2026年2月30日）与非法月份（13月）**整段消费且不产出任何项**：
 * 既不编一个"看起来像日期"的规范串，也不退回更粗的规则（否则会退化成只剩月份）。
 */
export function zhTemporalTerms(text: string): Set<string> {
  const out = new Set<string>()
  const consumed: Array<[number, number]> = []
  const free = (start: number, end: number): boolean =>
    !consumed.some(([s, e]) => !(end <= s || start >= e))

  for (const [re, build] of RULES) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0
      const end = start + m[0].length
      if (!free(start, end)) continue
      for (const term of build(m)) out.add(term)
      consumed.push([start, end])
    }
  }
  return out
}

// --- 精度包含（coverage） ---------------------------------------------------

const ABS_TERM = /^(?:([0-9]{4})(?:-([0-9]{2}))?(?:-([0-9]{2}))?|([0-9]{2})(?:-([0-9]{2}))?)$/
const WEEK_TERM = new RegExp(`^(上|下|本)?周([${WEEKDAY_CLASS}])?$`)

function parseAbs(term: string): [number | null, number | null, number | null] | undefined {
  const m = ABS_TERM.exec(term)
  if (!m) return undefined
  if (m[1] !== undefined) {
    return [Number(m[1]), m[2] === undefined ? null : Number(m[2]), m[3] === undefined ? null : Number(m[3])]
  }
  return [null, Number(m[4]), m[5] === undefined ? null : Number(m[5])]
}

function parseWeek(term: string): [string | null, string | null] | undefined {
  const m = WEEK_TERM.exec(term)
  if (!m) return undefined
  return [m[1] ?? null, m[2] ?? null]
}

/** scope 是否能覆盖 quote（只在同一族内比较；跨族一律不覆盖）。 */
function termCovered(quote: string, scope: string): boolean {
  const qa = parseAbs(quote)
  const sa = parseAbs(scope)
  if (qa && sa) {
    for (let i = 0; i < 3; i += 1) {
      const qv = qa[i]
      if (qv === null || qv === undefined) continue
      const sv = sa[i]
      if (sv === null || sv === undefined || sv !== qv) return false
    }
    return true
  }
  const qw = parseWeek(quote)
  const sw = parseWeek(scope)
  if (qw && sw) {
    if (qw[0] !== null && sw[0] !== qw[0]) return false
    if (qw[1] !== null && sw[1] !== qw[1]) return false
    return true
  }
  return false
}

/**
 * quote 的时间项是否全部被 scope 覆盖（⊆ 的精度包含加强版）。
 *
 * 先把普通集合 ⊆ 走一遍；不满足的项再试精度包含。因此**普通 ⊆ 成立就一定成立**，
 * 本函数只会把"证据更精确"的合法情形放进来，不会放宽"断言比证据更精确"的情形。
 */
export function zhTemporalSubset(
  quoteTerms: Iterable<string>,
  scopeTerms: Iterable<string>,
): boolean {
  const scope = new Set(scopeTerms)
  for (const q of new Set(quoteTerms)) {
    if (scope.has(q)) continue
    if (![...scope].some((s) => termCovered(q, s))) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// 6. 更正 / 指代 / 推测
// ---------------------------------------------------------------------------

/** 更正标记：说明"这段文本在改口"，不判断改的是什么。 */
export const ZH_CORRECTED: ReadonlySet<string> = new Set([
  '不是', '改成', '其实', '更正', '说错', '改口', '记错', '不对',
])

/** 指代标记：跨会话引用时容易把"上次"当成本次。 */
export const ZH_ANAPHOR: ReadonlySet<string> = new Set([
  '上次', '上回', '之前', '刚才', '前面说', '我们说', '你说过', '刚才那',
])

/** 推测/建议标记：这类话不能当作事实。 */
export const ZH_HEDGE: ReadonlySet<string> = new Set([
  '可能', '也许', '大概', '或许', '建议', '应该', '可以', '不妨', '大概率',
])

function hasAny(text: string, markers: ReadonlySet<string>): boolean {
  for (const marker of markers) {
    if (text.includes(marker)) return true
  }
  return false
}

export function zhCorrected(text: string): boolean {
  return hasAny(text, ZH_CORRECTED)
}

export function zhAnaphor(text: string): boolean {
  return hasAny(text, ZH_ANAPHOR)
}

export function zhHedge(text: string): boolean {
  return hasAny(text, ZH_HEDGE)
}

// ---------------------------------------------------------------------------
// 7. 证据相关的小工具（与 evidence.ts 配合，但保持纯函数）
// ---------------------------------------------------------------------------

/**
 * 一组证据里有多少"独立来源"：按 sourceKey 去重。
 * 放在这里是为了让判定层不必同时 import 两个模块。
 */
export function independentSourceCountOf(refs: Iterable<EvidenceRef>): number {
  return new Set([...refs].map((ref) => ref.sourceKey)).size
}

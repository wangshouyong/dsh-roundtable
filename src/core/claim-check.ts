/**
 * 簇正文的语义校验：四道**确定性**谓词，零模型。
 *
 * 为什么需要它：簇正文是唯一进 prompt 的东西，而之前只校验长度/回声/角色名前缀，
 * 模型完全可以把三条事实概括成一句它们并不支持的话，然后每轮回灌给所有 Agent。
 *
 * 为什么不用模型判："这句话是不是这些事实概括出来的"听起来必须用模型，但最常发生的四类失真
 * 都能机械查——伪造引用、否定翻转、时间倒置、说话人错位。模型只能做兜底（概括过度），
 * 且兜底只允许降级、不允许判死刑。
 *
 * 严重度：全部为 soft——只把簇从 active 降到 candidate，不拒绝写入（拒绝会让一次整理失败
 * 丢掉整轮共识）。hard 只留给结构错误（覆盖/错栏/指针）。
 */
import { zhNegatedExt, zhTemporalSubset, zhTemporalTerms } from './zh.ts'

/** 封闭原因表；顺序即判定顺序，也是报告里的固定顺序。 */
export type ClaimIssue =
  | 'fabricated_quote'
  | 'negation_flip'
  | 'temporal'
  | 'speaker_mismatch'

export const CLAIM_ISSUE_ORDER: readonly ClaimIssue[] = [
  'fabricated_quote',
  'negation_flip',
  'temporal',
  'speaker_mismatch',
]

export interface ClaimFactLike {
  text: string
  owner?: string
}

export interface ClaimCheckInput {
  /** 簇正文（已经过 normalizeClusterText）。 */
  text: string
  /** 模型给出的逐字引用；缺省表示"没有可校验的引用"。 */
  quote?: string
  /** 本簇覆盖的事实。 */
  facts: readonly ClaimFactLike[]
  /** 全群出现过的发言人名字：用来查"把别人的话安到他头上"。 */
  knownOwners?: readonly string[]
}

export interface ClaimCheckResult {
  ok: boolean
  issues: ClaimIssue[]
  /** 每个 issue 一句话说明（给面板/日志看，不参与判定）。 */
  details: Partial<Record<ClaimIssue, string>>
}

/** 去掉所有空白再比较：模型抄引用时常多一个空格或换行，不该因此判伪造。 */
function squash(text: string): string {
  return text.replace(/\s+/g, '')
}

/** 归因动词：只有"某人+动词"才算把主张归给别人；"某人的方案"不算。 */
const ATTRIBUTION_VERBS = '(说|认为|主张|提出|同意|反对|要求|负责|承诺|指出|表示|强调)'

function attributedOwners(text: string, owners: readonly string[]): string[] {
  const hits: string[] = []
  for (const owner of owners) {
    if (!owner) continue
    const pattern = new RegExp(`${owner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*${ATTRIBUTION_VERBS}`, 'u')
    if (pattern.test(text)) hits.push(owner)
  }
  return hits
}

/**
 * 四道谓词。返回的 issues 按 CLAIM_ISSUE_ORDER 固定顺序，已去重。
 *
 * 判定口径（都是"宁可漏、不假杀"的方向）：
 * - fabricated_quote：给了 quote 就必须能在某条事实原文里找到（去空白后包含）；
 * - negation_flip：正文带否定但没有任何事实带否定 → 加了否定；正文不带否定但所有事实都带否定 → 丢了否定；
 * - temporal：正文的时间项必须被事实的时间项覆盖（精度包含：证据可以更精确，断言不行）；
 * - speaker_mismatch：正文把某人的观点归给"不在本簇 owner 里"的人。
 */
export function checkClaim(input: ClaimCheckInput): ClaimCheckResult {
  const issues: ClaimIssue[] = []
  const details: Partial<Record<ClaimIssue, string>> = {}
  const text = input.text ?? ''
  const facts = input.facts ?? []

  // 1) verbatim：伪造引用
  const quote = (input.quote ?? '').trim()
  if (quote) {
    const target = squash(quote)
    const hit = facts.some((fact) => squash(fact.text).includes(target))
    if (!hit) {
      issues.push('fabricated_quote')
      details.fabricated_quote = `引用不在任何来源事实里：${quote.slice(0, 40)}`
    }
  }

  // 2) 否定极性
  if (facts.length > 0) {
    const textNegated = zhNegatedExt(text)
    const factNegated = facts.map((fact) => zhNegatedExt(fact.text))
    if (textNegated && !factNegated.some(Boolean)) {
      issues.push('negation_flip')
      details.negation_flip = '正文带否定，但没有任何来源事实带否定'
    } else if (!textNegated && factNegated.every(Boolean)) {
      issues.push('negation_flip')
      details.negation_flip = '所有来源事实都带否定，正文把否定丢了'
    }
  }

  // 3) 时间项（精度包含方向：正文 ⊆ 事实）
  const textTerms = zhTemporalTerms(text)
  if (textTerms.size > 0) {
    const factTerms = new Set<string>()
    for (const fact of facts) {
      for (const term of zhTemporalTerms(fact.text)) factTerms.add(term)
    }
    if (!zhTemporalSubset(textTerms, factTerms)) {
      issues.push('temporal')
      details.temporal = `正文时间项 ${[...textTerms].join('/')} 未被来源覆盖`
    }
  }

  // 4) 说话人错位
  const owners = new Set(facts.map((fact) => fact.owner).filter((owner): owner is string => Boolean(owner)))
  const candidates = (input.knownOwners ?? []).filter((name) => name && !owners.has(name))
  if (candidates.length > 0) {
    const hits = attributedOwners(text, candidates)
    if (hits.length > 0) {
      issues.push('speaker_mismatch')
      details.speaker_mismatch = `正文把观点归给 ${hits.join('/')}，但本簇来源不是他`
    }
  }

  const unique = CLAIM_ISSUE_ORDER.filter((issue) => issues.includes(issue))
  return { ok: unique.length === 0, issues: unique, details }
}

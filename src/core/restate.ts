/**
 * 重申归集：同一个人用同样意思再说一遍时，把那次发言的证据算到他之前的结论上。
 *
 * 为什么需要：证据挂在"发言"上，抽取却对"重申"去重——文字一样就不再产出事实。
 * 于是"我读了第二份材料，结论不变"这种发言，证据没有落点，主结论永远只有一个来源。
 *
 * 判据是确定性的、不需要模型：
 *   同一发言人 + 同一 fact 的正文被这条发言高覆盖（重叠系数 ≥ 阈值）。
 * 高覆盖是安全的：别人说话的用词不会恰好把你的结论整句覆盖；同一个人的复述才会。
 */
import type { EvidenceRef } from './evidence.ts'
import type { Fact, Message } from './types.ts'

/** 字符二元组（中文短文本最稳的表示；标点空白丢掉）。 */
function bigrams(text: string): Set<string> {
  const clean = text.replace(/[\s\p{P}\p{S}]/gu, '')
  const out = new Set<string>()
  if (clean.length < 2) {
    if (clean) out.add(clean)
    return out
  }
  for (let i = 0; i < clean.length - 1; i += 1) out.add(clean.slice(i, i + 2))
  return out
}

/** 重叠系数：交集 / 较小集合。结论句通常被整句包含在发言里，所以用这个而不是 Jaccard。 */
function overlapCoefficient(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared / Math.min(a.size, b.size)
}

/** 复述的覆盖阈值：比"近重复簇"松，因为发言正文通常很长，结论句被完全包含。 */
export const RESTATE_THRESHOLD = 0.45

/**
 * 返回 factId → 额外证据（来自同一发言人的重申）。
 * 只读，不修改入参。
 */
export function restatedEvidence(
  facts: readonly Fact[],
  messages: readonly Message[],
  threshold: number = RESTATE_THRESHOLD,
): Map<string, EvidenceRef[]> {
  const extra = new Map<string, EvidenceRef[]>()
  const speakers = messages.filter(
    (message) => message.kind === 'persona' && (message.evidenceRefs?.length ?? 0) > 0,
  )
  if (speakers.length === 0) return extra
  const byOwner = new Map<string, Message[]>()
  for (const message of speakers) {
    const list = byOwner.get(message.authorName)
    if (list) list.push(message)
    else byOwner.set(message.authorName, [message])
  }
  const messageTokens = new Map<Message, Set<string>>()
  for (const message of speakers) messageTokens.set(message, bigrams(message.text ?? ''))

  for (const fact of facts) {
    if (!fact.owner) continue
    const own = byOwner.get(fact.owner)
    if (!own?.length) continue
    const factTokens = bigrams(fact.text)
    if (factTokens.size === 0) continue
    const refs: EvidenceRef[] = []
    for (const message of own) {
      if (message.seq !== undefined && message.seq === fact.sourceMessageSeq) continue
      const tokens = messageTokens.get(message) ?? new Set<string>()
      if (overlapCoefficient(factTokens, tokens) < threshold) continue
      refs.push(...(message.evidenceRefs ?? []))
    }
    if (refs.length) extra.set(fact.factId, refs)
  }
  return extra
}

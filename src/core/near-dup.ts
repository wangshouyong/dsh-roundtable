/**
 * 事实近重复检测：同一句话的两种写法（少个标点、多一个限定词）不该被当成两条依据。
 *
 * 为什么不用编辑距离：中文短句的编辑距离对"多三个字"极其敏感，而我们要的恰恰是
 * "一条是另一条的压缩版"。这里用**重叠系数**（交集 / 较短集合），对"包含"关系友好：
 *   「每人提一个工作流，随便一个就行」 vs 「每人提一个工作流」 → 1.0
 * 而不是 Jaccard（那会算成 0.46，判不出来）。
 *
 * 纯函数，无 IO。
 */

export interface NearDupFactLike {
  factId: string
  kind: string
  text: string
}

/** 默认阈值：重叠系数 ≥ 0.8 且较短一条至少 4 个字。 */
export const NEAR_DUP_THRESHOLD = 0.8
export const NEAR_DUP_MIN_CHARS = 4

/** 去掉标点/空白，只留汉字与字母数字。 */
export function normalizeForDup(text: string): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/[^\p{Script=Han}a-z0-9]/gu, '')
}

/** 字符 bigram 集合（长度 1 的串返回单字）。 */
function bigrams(text: string): Set<string> {
  const chars = Array.from(text)
  if (chars.length <= 1) return new Set(chars)
  const out = new Set<string>()
  for (let i = 0; i + 1 < chars.length; i += 1) out.add(`${chars[i]}${chars[i + 1]}`)
  return out
}

/** 重叠系数：交集 / 较短集合大小。任一边为空 → 0。 */
export function overlapCoefficient(left: string, right: string): number {
  const a = bigrams(normalizeForDup(left))
  const b = bigrams(normalizeForDup(right))
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared / Math.min(a.size, b.size)
}

/**
 * 找出近重复组（同 kind 才比较，避免把"决定"和"待办"的同一句话并到一起）。
 *
 * 返回 `factId -> 组内第一条的 factId`：只在**非首条**上出现映射，方便 UI 标"疑似重复"。
 * 复杂度 O(n²)，事实量在几百条量级，够用；真到几千条再换倒排。
 */
export function markNearDuplicates(
  facts: readonly NearDupFactLike[],
  options: { threshold?: number; minChars?: number } = {},
): Map<string, string> {
  const threshold = options.threshold ?? NEAR_DUP_THRESHOLD
  const minChars = options.minChars ?? NEAR_DUP_MIN_CHARS
  const canonical = new Map<string, string>()
  const byKind = new Map<string, NearDupFactLike[]>()
  for (const fact of facts) {
    const list = byKind.get(fact.kind) ?? []
    list.push(fact)
    byKind.set(fact.kind, list)
  }
  for (const list of byKind.values()) {
    const kept: NearDupFactLike[] = []
    for (const fact of list) {
      const text = normalizeForDup(fact.text)
      if (Array.from(text).length < minChars) {
        kept.push(fact)
        continue
      }
      const hit = kept.find((prev) => overlapCoefficient(prev.text, fact.text) >= threshold)
      if (hit) canonical.set(fact.factId, hit.factId)
      else kept.push(fact)
    }
  }
  return canonical
}

/** 只要组：把映射翻成 [首条, ...重复条] 的数组。 */
export function nearDuplicateGroups(
  facts: readonly NearDupFactLike[],
  options: { threshold?: number; minChars?: number } = {},
): string[][] {
  const canonical = markNearDuplicates(facts, options)
  const groups = new Map<string, string[]>()
  for (const [dupId, canonicalId] of canonical) {
    const list = groups.get(canonicalId) ?? [canonicalId]
    list.push(dupId)
    groups.set(canonicalId, list)
  }
  return [...groups.values()]
}

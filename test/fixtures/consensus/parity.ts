/**
 * 共识状态 / 交接单 等价性门禁（fixture 校验器）。
 *
 * 只做结构校验，不依赖任何实现：未来的 consensus builder 输出必须先通过这里，
 * 才能替换现有的 facts 层。所有校验都返回错误列表（空数组 = 通过），便于在测试里
 * 同时证明“合法输出通过”和“错误输出被拦截”。
 */

export type Lane = 'A' | 'B' | 'C' | 'D'

export interface FixtureFact {
  factId: string
  eventSeq: number
  kind: string
  owner: string
  source: string
  text: string
}

export interface FixtureMessage {
  seq: number
  id: string
  kind: string
  author: string
  text: string
}

export interface ResolvedRef {
  messageSeq: number
  messageId: string
  method: string
  score: number
}

export interface FixtureCluster {
  id: string
  lane: Lane
  kind: string
  factIds: string[]
  derived?: boolean
  derivedFrom?: string
  note?: string
}

export interface FixtureMetrics {
  facts: number
  userFacts: number
  personaFacts: number
  clusters: number
  derived: number
  mergedFacts: number
  duplicateMerges: number
  archivedFacts: number
  laneCounts: Record<Lane, number>
  handoffChars: number
  resolvedRefs: number
}

export interface Fixture {
  schema: string
  legacy: boolean
  source: {
    stateFile: string
    threadId: string
    threadTitle: string
    messageCount: number
    factCount: number
  }
  facts: FixtureFact[]
  messages: FixtureMessage[]
  resolvedRefs: Record<string, ResolvedRef>
  expected: {
    clusters: FixtureCluster[]
    handoff: string
    metrics: FixtureMetrics
  }
  gate: {
    handoffMaxChars: number
    sections: string[]
    requiredTokens: string[]
    forbiddenMarkers: string[]
    minRefs: number
  }
}

export const LANES: readonly Lane[] = ['A', 'B', 'C', 'D']

function signaturesOf(clusters: readonly FixtureCluster[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const cluster of clusters) {
    const signature = `${cluster.lane}|${[...cluster.factIds].sort().join(',')}`
    map.set(signature, cluster.id)
  }
  return map
}

export function validateClusters(actual: readonly FixtureCluster[], fixture: Fixture): string[] {
  const errors: string[] = []
  const factById = new Map(fixture.facts.map((fact) => [fact.factId, fact]))
  const expected = fixture.expected.clusters
  const expectedById = new Map(expected.map((cluster) => [cluster.id, cluster]))
  const ownerOf = new Map<string, string>()
  for (const cluster of actual) {
    if (!LANES.includes(cluster.lane)) {
      errors.push(`未知 lane：${cluster.id} -> ${String(cluster.lane)}`)
      continue
    }
    if (!Array.isArray(cluster.factIds) || cluster.factIds.length === 0) {
      errors.push(`空簇：${cluster.id}`)
      continue
    }
    for (const factId of cluster.factIds) {
      const fact = factById.get(factId)
      if (!fact) {
        errors.push(`未知 factId：${cluster.id} -> ${factId}`)
        continue
      }
      if (cluster.derived) continue
      const previous = ownerOf.get(factId)
      if (previous) errors.push(`重复分配：${factId} 同时出现在 ${previous} 与 ${cluster.id}`)
      else ownerOf.set(factId, cluster.id)
    }
  }
  for (const fact of fixture.facts) {
    if (!ownerOf.has(fact.factId)) {
      errors.push(`丢失：${fact.factId}（${fact.text.slice(0, 24)}…）未进入任何非派生簇`)
    }
  }
  const actualNonDerived = actual.filter((cluster) => !cluster.derived)
  const expectedNonDerived = expected.filter((cluster) => !cluster.derived)
  const actualSignatures = signaturesOf(actualNonDerived)
  const expectedSignatures = signaturesOf(expectedNonDerived)
  for (const [signature, id] of expectedSignatures) {
    if (!actualSignatures.has(signature)) {
      errors.push(`缺簇：期望 ${id}（lane=${signature.split('|')[0]}，${signature.length} 字符签名）`)
    }
  }
  for (const [signature, id] of actualSignatures) {
    if (!expectedSignatures.has(signature)) {
      errors.push(`多簇/错位：实际 ${id} 不在期望中（lane=${signature.split('|')[0]}）`)
    }
  }
  for (const cluster of actual.filter((item) => item.derived)) {
    const source = cluster.derivedFrom ? expectedById.get(cluster.derivedFrom) : undefined
    if (cluster.derivedFrom && !source) errors.push(`派生来源不存在：${cluster.id} -> ${cluster.derivedFrom}`)
    if (source && !cluster.factIds.every((factId) => source.factIds.includes(factId))) {
      errors.push(`派生 factIds 不在来源簇里：${cluster.id}`)
    }
  }
  const laneCounts = LANES.reduce((counts, lane) => {
    counts[lane] = actualNonDerived.filter((cluster) => cluster.lane === lane).length
    return counts
  }, {} as Record<Lane, number>)
  for (const lane of LANES) {
    const want = fixture.expected.metrics.laneCounts[lane]
    if (laneCounts[lane] !== want) errors.push(`lane 数量不符：${lane} 期望 ${want}，实际 ${laneCounts[lane]}`)
  }
  const merged = actualNonDerived.reduce((total, cluster) => total + cluster.factIds.length - 1, 0)
  if (merged !== fixture.expected.metrics.mergedFacts) {
    errors.push(`合并条数不符：期望 ${fixture.expected.metrics.mergedFacts}，实际 ${merged}`)
  }
  const archived = actualNonDerived
    .filter((cluster) => cluster.lane === 'D')
    .reduce((total, cluster) => total + cluster.factIds.length, 0)
  if (archived !== fixture.expected.metrics.archivedFacts) {
    errors.push(`归档条数不符：期望 ${fixture.expected.metrics.archivedFacts}，实际 ${archived}`)
  }
  if (actualNonDerived.length !== fixture.expected.metrics.clusters) {
    errors.push(`簇数不符：期望 ${fixture.expected.metrics.clusters}，实际 ${actualNonDerived.length}`)
  }
  if (fixture.legacy) {
    for (const cluster of actualNonDerived) {
      for (const factId of cluster.factIds) {
        const fact = factById.get(factId)
        if (!fact) continue
        const userFact = fact.owner === '用户' || fact.owner === '你'
        const allowed = userFact ? ['A', 'C'] : ['B', 'D']
        if (!allowed.includes(cluster.lane)) {
          errors.push(`来源错栏：${factId}（${fact.owner}）在 ${cluster.id}（${cluster.lane}）`)
        }
      }
    }
  }
  return errors
}

export function validateHandoff(markdown: string, fixture: Fixture): string[] {
  const errors: string[] = []
  const { gate } = fixture
  for (const section of gate.sections) {
    const matches = markdown.split('\n').filter((line) => line.trimStart().startsWith(section)).length
    if (matches === 0) errors.push(`缺段：${section}`)
    if (matches > 1) errors.push(`重复段：${section}`)
  }
  if (markdown.length > gate.handoffMaxChars) {
    errors.push(`超长：${markdown.length} > ${gate.handoffMaxChars}`)
  }
  const knownSeqs = new Set(fixture.facts.map((fact) => fact.eventSeq))
  const refs = [...markdown.matchAll(/#(\d+)/g)].map((match) => Number(match[1]))
  if (refs.length < gate.minRefs) errors.push(`引用过少：${refs.length} < ${gate.minRefs}`)
  for (const ref of refs) {
    if (!knownSeqs.has(ref)) errors.push(`引用不存在：#${ref}`)
  }
  for (const token of gate.requiredTokens) {
    if (!markdown.includes(token)) errors.push(`缺关键事实：${token}`)
  }
  for (const marker of gate.forbiddenMarkers) {
    if (markdown.includes(marker)) errors.push(`混入回声：${marker}`)
  }
  return errors
}

export interface ProvenanceEntry {
  factId: string
  sourceMessageId?: string | null
}

export function validateProvenance(
  entries: readonly ProvenanceEntry[],
  fixture: Fixture,
  options: { allowLegacyNull: boolean },
): string[] {
  const errors: string[] = []
  const factIds = new Set(fixture.facts.map((fact) => fact.factId))
  const messageIds = new Set(fixture.messages.map((message) => message.id))
  if (entries.length === 0) errors.push('provenance 条目为空')
  for (const entry of entries) {
    if (!factIds.has(entry.factId)) errors.push(`未知 factId：${entry.factId}`)
    if (!entry.sourceMessageId) {
      if (!options.allowLegacyNull) errors.push(`缺 sourceMessageId：${entry.factId}`)
      continue
    }
    if (!messageIds.has(entry.sourceMessageId)) {
      errors.push(`sourceMessageId 不存在：${entry.factId} -> ${entry.sourceMessageId}`)
    }
  }
  return errors
}

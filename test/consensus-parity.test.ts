import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  validateClusters,
  validateHandoff,
  validateProvenance,
  type Fixture,
  type FixtureCluster,
} from './fixtures/consensus/parity.ts'

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/consensus/legacy-78.json', import.meta.url), 'utf8'),
) as Fixture

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

describe('consensus parity fixture · 自洽与基线', () => {
  it('78 条事实 → 49 簇 + 1 派生，用户/角色来源与 lane 全部自洽', () => {
    expect(fixture.schema).toBe('consensus-parity-fixture-v1')
    expect(fixture.legacy).toBe(true)
    expect(fixture.facts).toHaveLength(78)
    expect(new Set(fixture.facts.map((fact) => fact.factId)).size).toBe(78)
    expect(new Set(fixture.facts.map((fact) => fact.eventSeq)).size).toBe(78)
    expect(fixture.expected.metrics).toMatchObject({
      facts: 78,
      userFacts: 47,
      personaFacts: 31,
      clusters: 49,
      derived: 1,
      mergedFacts: 29,
      duplicateMerges: 22,
      archivedFacts: 8,
      laneCounts: { A: 25, B: 20, C: 3, D: 1 },
      handoffChars: fixture.expected.metrics.handoffChars,
      resolvedRefs: 22,
    })
    expect(fixture.expected.clusters.filter((cluster) => !cluster.derived)).toHaveLength(49)
    expect(fixture.expected.clusters.filter((cluster) => cluster.derived)).toHaveLength(1)
    expect(validateClusters(fixture.expected.clusters, fixture)).toEqual([])
  })

  it('1 屏交接单样例：6 段、≤900 字、引用全部可对照、无 prompt 回声', () => {
    expect(fixture.expected.handoff.length).toBe(fixture.expected.metrics.handoffChars)
    expect(validateHandoff(fixture.expected.handoff, fixture)).toEqual([])
  })

  it('legacy 数据已文本回指 22 条，其余 56 条必须靠新管线写 sourceMessageId 补齐', () => {
    expect(Object.keys(fixture.resolvedRefs)).toHaveLength(22)
    for (const [factId, ref] of Object.entries(fixture.resolvedRefs)) {
      expect(fixture.facts.some((fact) => fact.factId === factId)).toBe(true)
      expect(fixture.messages.some((message) => message.id === ref.messageId && message.seq === ref.messageSeq)).toBe(true)
    }
    expect(78 - Object.keys(fixture.resolvedRefs).length).toBe(56)
  })
})

describe('consensus parity gate · 负例（门禁必须真的拦得住）', () => {
  it('丢失一条用户指令 → 报丢失', () => {
    const clusters = clone(fixture.expected.clusters)
    const target = clusters.find((cluster) => !cluster.derived && cluster.factIds.length > 0)
    expect(target).toBeDefined()
    target!.factIds.pop()
    const errors = validateClusters(clusters, fixture)
    expect(errors.some((error) => error.startsWith('丢失：'))).toBe(true)
  })

  it('用户指令被挪到 B 栏 → 报错栏', () => {
    const clusters = clone(fixture.expected.clusters)
    const a = clusters.find((cluster) => cluster.id === 'A1')
    expect(a).toBeDefined()
    a!.lane = 'B'
    const errors = validateClusters(clusters, fixture)
    expect(errors.some((error) => error.includes('来源错栏') || error.includes('缺簇') || error.includes('多簇'))).toBe(true)
  })

  it('把两条无关条目合并成一簇 → 报缺簇/多簇', () => {
    const clusters = clone(fixture.expected.clusters)
    const a1 = clusters.find((cluster) => cluster.id === 'A1')!
    const b1 = clusters.find((cluster) => cluster.id === 'B1')!
    a1.factIds.push(...b1.factIds)
    const index = clusters.indexOf(b1)
    clusters.splice(index, 1)
    const errors = validateClusters(clusters, fixture)
    expect(errors.some((error) => error.includes('缺簇'))).toBe(true)
    expect(errors.some((error) => error.includes('多簇'))).toBe(true)
  })

  it('同一 factId 进两个簇 → 报重复分配', () => {
    const clusters = clone(fixture.expected.clusters)
    const a1 = clusters.find((cluster) => cluster.id === 'A1')!
    const a2 = clusters.find((cluster) => cluster.id === 'A2')!
    a2.factIds.push(a1.factIds[0])
    const errors = validateClusters(clusters, fixture)
    expect(errors.some((error) => error.startsWith('重复分配：'))).toBe(true)
  })

  it('派生簇伪造来源 → 报派生来源不存在', () => {
    const clusters = clone(fixture.expected.clusters)
    const derived = clusters.find((cluster) => cluster.derived)!
    derived.derivedFrom = 'C99'
    const errors = validateClusters(clusters, fixture)
    expect(errors.some((error) => error.startsWith('派生来源不存在：'))).toBe(true)
  })

  it('交接单混入 [当前消息] 回声 → 报回声', () => {
    const errors = validateHandoff(`${fixture.expected.handoff}\n[当前消息] #1 你：在吗`, fixture)
    expect(errors.some((error) => error.startsWith('混入回声：'))).toBe(true)
  })

  it('交接单引用不存在的 #99999 → 报假引用', () => {
    const errors = validateHandoff(`${fixture.expected.handoff}\n【未决】#99999`, fixture)
    expect(errors.some((error) => error.startsWith('引用不存在：#99999'))).toBe(true)
  })

  it('交接单超过 1 屏（>900 字）→ 报超长', () => {
    const errors = validateHandoff(fixture.expected.handoff + '补'.repeat(200), fixture)
    expect(errors.some((error) => error.startsWith('超长：'))).toBe(true)
  })

  it('交接单缺段 → 报缺段', () => {
    const text = fixture.expected.handoff.split('\n').filter((line) => !line.startsWith('【任务】')).join('\n')
    const errors = validateHandoff(text, fixture)
    expect(errors).toContain('缺段：【任务】')
  })

  it('空输出不会被门禁放过（防“空单通过”）', () => {
    expect(validateClusters([], fixture).length).toBeGreaterThan(0)
    expect(validateHandoff('', fixture).length).toBeGreaterThan(0)
    expect(validateClusters([{ id: 'A1', lane: 'A', kind: '约束', factIds: ['f_missing'] } as FixtureCluster], fixture).length).toBeGreaterThan(0)
  })
})

describe('provenance 契约 · legacy 允许空，新输出必须 100% 回指消息', () => {
  const resolvedEntries = Object.entries(fixture.resolvedRefs).map(([factId, ref]) => ({
    factId,
    sourceMessageId: ref.messageId,
  }))

  it('22 条已回指的条目在严格模式下全部通过', () => {
    expect(validateProvenance(resolvedEntries, fixture, { allowLegacyNull: false })).toEqual([])
  })

  it('legacy 允许空：78 条无回指的条目只在宽容模式通过', () => {
    const legacyEntries = fixture.facts.map((fact) => ({ factId: fact.factId }))
    expect(validateProvenance(legacyEntries, fixture, { allowLegacyNull: true })).toEqual([])
    expect(validateProvenance(legacyEntries, fixture, { allowLegacyNull: false })).toHaveLength(78)
  })

  it('伪造 sourceMessageId → 报不存在', () => {
    const errors = validateProvenance(
      [{ factId: resolvedEntries[0].factId, sourceMessageId: 'm_not_exist' }],
      fixture,
      { allowLegacyNull: false },
    )
    expect(errors.some((error) => error.startsWith('sourceMessageId 不存在：'))).toBe(true)
  })
})

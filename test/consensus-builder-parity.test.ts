import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildConsensusState, type ConsensusDraft, type ConsensusFact, type ConsensusState } from '../src/core/consensus.ts'
import { validateClusters, type Fixture, type FixtureCluster } from './fixtures/consensus/parity.ts'

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/consensus/legacy-78.json', import.meta.url), 'utf8'),
) as Fixture

function consensusFacts(): ConsensusFact[] {
  return fixture.facts.map((fact) => ({
    factId: fact.factId,
    eventSeq: fact.eventSeq,
    kind: fact.kind,
    owner: fact.owner,
    text: fact.text,
    sourceMessageId: fixture.resolvedRefs[fact.factId]?.messageId ?? null,
    sourceMessageSeq: fixture.resolvedRefs[fact.factId]?.messageSeq ?? null,
  }))
}

function reviewedDraft(): ConsensusDraft {
  const facts = consensusFacts()
  const longestText = (factIds: readonly string[]): string => {
    const texts = factIds
      .map((factId) => facts.find((fact) => fact.factId === factId))
      .filter((fact): fact is ConsensusFact => Boolean(fact))
      .map((fact) => fact.text)
      .sort((left, right) => right.length - left.length)
    return texts[0] ?? ''
  }
  return {
    clusters: fixture.expected.clusters
      .filter((cluster) => !cluster.derived)
      .map((cluster) => ({
        key: cluster.id,
        lane: cluster.lane,
        kind: cluster.kind,
        factIds: [...cluster.factIds],
        text: longestText(cluster.factIds),
      })),
    derived: fixture.expected.clusters
      .filter((cluster) => cluster.derived)
      .map((cluster) => ({
        key: cluster.id,
        lane: 'C' as const,
        kind: cluster.kind,
        fromKey: cluster.derivedFrom ?? 'C3',
        factIds: [...cluster.factIds],
        text: '淇淇：只看代码，给漏洞文件与行号（由 #26 拆出）',
      })),
  }
}

function toFixtureClusters(state: ConsensusState): FixtureCluster[] {
  return [
    ...state.clusters.map((cluster) => ({
      id: cluster.key,
      lane: cluster.lane,
      kind: cluster.kind,
      factIds: [...cluster.factIds],
    })),
    ...state.derived.map((cluster) => ({
      id: cluster.key,
      lane: cluster.lane,
      kind: cluster.kind,
      factIds: [...cluster.factIds],
      derived: true,
      derivedFrom: cluster.fromKey,
    })),
  ]
}

describe('consensus builder × 独立门禁', () => {
  it('从评审草稿物化出的状态通过 78 条 fixture 的完整门禁', () => {
    const result = buildConsensusState(consensusFacts(), reviewedDraft(), {
      mode: 'legacy',
      knownMessageIds: fixture.messages.map((message) => message.id),
    })
    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)
    const state = result.state!
    expect(state.metrics).toMatchObject({
      facts: 78,
      clusters: 49,
      derived: 1,
      lanes: { A: 25, B: 20, C: 3, D: 1 },
      archivedFacts: 8,
      mergedFacts: 29,
    })
    expect(state.provenance).toMatchObject({ expected: 78, resolved: 22 })
    expect(state.provenance.missingFactIds).toHaveLength(56)
    expect(validateClusters(toFixtureClusters(state), fixture)).toEqual([])
  })

  it('new 模式严格拒绝 56 条无 sourceMessageId 的旧事实', () => {
    const result = buildConsensusState(consensusFacts(), reviewedDraft(), {
      mode: 'new',
      knownMessageIds: fixture.messages.map((message) => message.id),
    })
    expect(result.ok).toBe(false)
    expect(result.errors.filter((error) => error.startsWith('缺 sourceMessageId')).length).toBe(56)
    expect(result.state).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import { buildConsensusState, type ConsensusDraft, type ConsensusFact } from '../src/core/consensus.ts'

function fact(id: string, text: string, owner: string, eventSeq = 1): ConsensusFact {
  return { factId: id, eventSeq, kind: 'stance', owner, text }
}

function build(facts: ConsensusFact[], draft: ConsensusDraft) {
  return buildConsensusState(facts, draft, { mode: 'legacy' })
}

describe('语义校验接进 builder', () => {
  it('否定翻转 → 降 candidate，并留原因', () => {
    const built = build(
      [fact('f1', '淇淇有权限跑测试', '淇淇')],
      { clusters: [{ key: 'B1', lane: 'B', kind: '立场', text: '淇淇没有权限跑测试', factIds: ['f1'] }] },
    )
    expect(built.ok).toBe(true)
    const cluster = built.state?.clusters[0]
    expect(cluster?.status).toBe('candidate')
    expect(cluster?.claimIssues).toContain('negation_flip')
  })

  it('干净的簇保持 active，不留原因', () => {
    const built = build(
      [fact('f1', '敏敏说方案 A 更稳', '敏敏')],
      { clusters: [{ key: 'B1', lane: 'B', kind: '立场', text: '方案 A 更稳', factIds: ['f1'] }] },
    )
    const cluster = built.state?.clusters[0]
    expect(cluster?.status).toBe('active')
    expect(cluster?.claimIssues).toBeUndefined()
  })

  it('伪造引用 → 降 candidate', () => {
    const built = build(
      [fact('f1', '敏敏说方案 A 更稳', '敏敏')],
      {
        clusters: [{
          key: 'B1',
          lane: 'B',
          kind: '立场',
          text: '方案 A 更稳',
          quote: '方案 A 一定行',
          factIds: ['f1'],
        }],
      },
    )
    const cluster = built.state?.clusters[0]
    expect(cluster?.status).toBe('candidate')
    expect(cluster?.claimIssues).toContain('fabricated_quote')
  })

  it('引用能在来源里找到 → 不降级', () => {
    const built = build(
      [fact('f1', '敏敏说方案 A 更稳', '敏敏')],
      {
        clusters: [{
          key: 'B1',
          lane: 'B',
          kind: '立场',
          text: '方案 A 更稳',
          quote: '方案 A 更稳',
          factIds: ['f1'],
        }],
      },
    )
    const cluster = built.state?.clusters[0]
    expect(cluster?.status).toBe('active')
    expect(cluster?.quote).toBe('方案 A 更稳')
  })

  it('能力自述（D 栏）不参与语义校验', () => {
    const built = build(
      [fact('f1', '淇淇没有 shell 权限', '淇淇')],
      {
        clusters: [{
          key: 'D1',
          lane: 'D',
          kind: '能力自述',
          text: '淇淇没有 shell 权限',
          factIds: ['f1'],
        }],
      },
    )
    const cluster = built.state?.clusters[0]
    expect(cluster?.status).toBe('archived')
    expect(cluster?.claimIssues).toBeUndefined()
  })

  it('降级后的簇不再进 prompt 的权威段，而是落到待确认', () => {
    const built = build(
      [fact('f1', '淇淇有权限跑测试', '淇淇')],
      { clusters: [{ key: 'B1', lane: 'B', kind: '立场', text: '淇淇没有权限跑测试', factIds: ['f1'] }] },
    )
    const cluster = built.state?.clusters[0]
    expect(cluster?.status).toBe('candidate')
  })

  it('被否与改口从 superseded 链派生，不新增事件类型', () => {
    const built = build(
      [fact('f1', '先做 A 方案', '敏敏'), fact('f2', '改做 B 方案', '敏敏', 2)],
      {
        clusters: [
          {
            key: 'B1', lane: 'B', kind: '立场', text: '先做 A 方案', factIds: ['f1'],
            status: 'superseded', supersededByKey: 'B2', supersededReason: 'A 方案延期',
          },
          { key: 'B2', lane: 'B', kind: '立场', text: '改做 B 方案', factIds: ['f2'] },
        ],
      },
    )
    expect(built.state?.process.refuted).toEqual([{ target: 'B1', by: 'B2', reason: 'A 方案延期' }])
    expect(built.state?.process.positionChanges).toEqual([
      { owner: '敏敏', from: '先做 A 方案', to: '改做 B 方案' },
    ])
  })

  it('没有 superseded 时过程留痕为空', () => {
    const built = build(
      [fact('f1', '敏敏说方案 A 更稳', '敏敏')],
      { clusters: [{ key: 'B1', lane: 'B', kind: '立场', text: '方案 A 更稳', factIds: ['f1'] }] },
    )
    expect(built.state?.process).toEqual({ refuted: [], positionChanges: [] })
  })

  it('证据过期 → 标 staleEvidence 并降级', () => {
    const ref = { kind: 'file' as const, ref: 'd:/x/a.ts', sourceKey: 'file:abc', observationKey: 'file:def', contentHash: 'h1' }
    const facts = [
      { factId: 'f1', eventSeq: 1, kind: 'stance', owner: '敏敏', text: '方案 A 更稳', evidenceRefs: [ref] },
    ]
    const draft: ConsensusDraft = {
      clusters: [{ key: 'B1', lane: 'B', kind: '立场', text: '方案 A 更稳', factIds: ['f1'] }],
    }
    const stale = buildConsensusState(facts, draft, {
      mode: 'legacy',
      evidenceHashes: new Map([[ref.sourceKey, 'h2']]),
    }).state!.clusters[0]!
    expect(stale.status).toBe('candidate')
    expect(stale.staleEvidence).toBe(true)

    const fresh = buildConsensusState(facts, draft, {
      mode: 'legacy',
      evidenceHashes: new Map([[ref.sourceKey, 'h1']]),
    }).state!.clusters[0]!
    expect(fresh.status).toBe('active')
    expect(fresh.staleEvidence).toBeUndefined()
  })
})

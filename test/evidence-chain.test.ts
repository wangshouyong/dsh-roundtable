import { describe, expect, it } from 'vitest'
import { factsFromMessages } from '../src/core/facts.ts'
import { buildConsensusState, type ConsensusFact } from '../src/core/consensus.ts'
import { makeEvidenceRef } from '../src/core/evidence.ts'
import type { Message } from '../src/core/types.ts'

const ref = makeEvidenceRef('file', 'D:/x/a.ts', 'v1')!

function message(over: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    threadId: 't1',
    seq: 1,
    kind: 'user',
    authorName: '你',
    text: '记住：用 A 方案',
    createdAt: 1000,
    ...over,
  }
}

describe('证据从消息传到事实', () => {
  it('消息带 evidenceRefs，抽出来的事实带上同一份', () => {
    const projection = factsFromMessages([message({ evidenceRefs: [ref] })])
    expect(projection.active).toHaveLength(1)
    expect(projection.active[0]?.evidenceRefs?.[0]?.sourceKey).toBe(ref.sourceKey)
  })

  it('消息没证据就不编一个', () => {
    const projection = factsFromMessages([message()])
    expect(projection.active[0]?.evidenceRefs).toBeUndefined()
  })
})

describe('原生会话：从真实 tool-call 参数采集证据', () => {
  function toolTurn(name: string, args: unknown, result: string) {
    return [
      { role: 'assistant', content: [{ type: 'tool-call', name, arguments: args }] },
      { role: 'tool', content: [{ type: 'text', text: result }] },
    ]
  }

  it('read_file 产出文件证据，且用真实参数不是截断预览', async () => {
    const { hostToolEvidence } = await import('../src/host/agent-session.ts')
    const evidence = await hostToolEvidence(toolTurn('read_file', { path: 'D:/x/a.ts' }, 'file body') as never)
    expect(evidence).toHaveLength(1)
    expect(evidence[0]?.kind).toBe('file')
    expect(evidence[0]?.ref).toBe('d:/x/a.ts')
  })

  it('同一文件读两次只算一条观察', async () => {
    const { hostToolEvidence } = await import('../src/host/agent-session.ts')
    const messages = [
      ...toolTurn('read_file', { path: 'D:/x/a.ts' }, 'same body'),
      ...toolTurn('read_file', { path: 'D:/x/a.ts' }, 'same body'),
    ]
    expect(await hostToolEvidence(messages as never)).toHaveLength(1)
  })

  it('写文件不产生证据', async () => {
    const { hostToolEvidence } = await import('../src/host/agent-session.ts')
    expect(await hostToolEvidence(toolTurn('write_file', { path: 'D:/x/a.md' }, 'ok') as never)).toEqual([])
  })
})

describe('证据从事实聚合到簇', () => {
  const twoFacts = (left = ref, right = makeEvidenceRef('file', 'D:/x/b.ts', 'v1')!): ConsensusFact[] => [
    { factId: 'f1', eventSeq: 1, kind: 'stance', owner: '敏敏', text: '主链路堵上了', evidenceRefs: [left] },
    { factId: 'f2', eventSeq: 2, kind: 'stance', owner: '淇淇', text: '主链路确实堵上了', evidenceRefs: [right] },
  ]

  const draft = {
    clusters: [{ key: 'B1', lane: 'B' as const, kind: '立场', text: '主链路堵上了', factIds: ['f1', 'f2'] }],
  }

  it('两个独立来源 → independentSources = 2', () => {
    const state = buildConsensusState(twoFacts(), draft, { mode: 'legacy' }).state!
    const cluster = state.clusters[0]!
    expect(cluster.evidenceRefs).toHaveLength(2)
    expect(cluster.independentSources).toBe(2)
  })

  it('同一文件的两个版本 → 独立来源仍是 1', () => {
    const sameFileV2 = makeEvidenceRef('file', 'D:/x/a.ts', 'v2')!
    const state = buildConsensusState(twoFacts(ref, sameFileV2), draft, { mode: 'legacy' }).state!
    const cluster = state.clusters[0]!
    expect(cluster.evidenceRefs).toHaveLength(2)
    expect(cluster.independentSources).toBe(1)
  })
})

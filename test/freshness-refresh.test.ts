import { describe, expect, it } from 'vitest'
import { ImService } from '../src/core/im.ts'
import { makeEvidenceRef } from '../src/core/evidence.ts'
import type { Thread } from '../src/core/types.ts'

const ref = makeEvidenceRef('file', 'D:/x/a.ts', 'h1')!

function seed(status: 'active' | 'candidate' = 'active') {
  const thread = {
    id: 't1',
    kind: 'group',
    title: '群',
    topic: '',
    shortSummary: '',
    memberIds: [],
    members: [],
    projectRoot: '.',
    messages: [],
    unread: 0,
    roundMode: 'idle',
    createdAt: 0,
    updatedAt: 0,
    consensusState: {
      version: 'consensus-v1:test',
      clusters: [
        {
          key: 'B1',
          lane: 'B',
          kind: '决定',
          text: '指纹绑内容',
          factIds: ['f1'],
          refs: [],
          status,
          evidenceRefs: [ref],
        },
      ],
      derived: [],
      process: { refuted: [], positionChanges: [] },
      metrics: {},
    },
  } as unknown as Thread
  const im = new ImService({} as never, undefined, { personas: [], threads: [thread], memories: [] } as never)
  return { im, thread }
}

describe('证据新鲜度复核（独立于重聚类）', () => {
  it('内容变了 → 标 staleEvidence 并把权威簇降为候选', async () => {
    const { im, thread } = seed('active')
    im.setEvidenceHasher(async () => new Map([[ref.sourceKey, 'h2']]))
    await im.refreshEvidenceFreshness('t1')
    const cluster = thread.consensusState!.clusters[0]
    expect(cluster.staleEvidence).toBe(true)
    expect(cluster.status).toBe('candidate')
  })

  it('内容没变 → 不动', async () => {
    const { im, thread } = seed('active')
    im.setEvidenceHasher(async () => new Map([[ref.sourceKey, 'h1']]))
    await im.refreshEvidenceFreshness('t1')
    const cluster = thread.consensusState!.clusters[0]
    expect(cluster.staleEvidence).toBeUndefined()
    expect(cluster.status).toBe('active')
  })

  it('读不到（undefined）不算过期', async () => {
    const { im, thread } = seed('active')
    im.setEvidenceHasher(async () => new Map([[ref.sourceKey, undefined]]))
    await im.refreshEvidenceFreshness('t1')
    const cluster = thread.consensusState!.clusters[0]
    expect(cluster.staleEvidence).toBeUndefined()
    expect(cluster.status).toBe('active')
  })

  it('没有 hasher → 直接跳过，不报错', async () => {
    const { im, thread } = seed('active')
    await im.refreshEvidenceFreshness('t1')
    expect(thread.consensusState!.clusters[0].staleEvidence).toBeUndefined()
  })

  it('hasher 抛错 → 跳过，不把簇误标', async () => {
    const { im, thread } = seed('active')
    im.setEvidenceHasher(async () => { throw new Error('boom') })
    await im.refreshEvidenceFreshness('t1')
    expect(thread.consensusState!.clusters[0].staleEvidence).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import { detectSharedSources, echoClusterKeys } from '../src/core/echo.ts'
import { makeEvidenceRef } from '../src/core/evidence.ts'

const sameFile = makeEvidenceRef('file', 'D:/x/a.ts', 'v1')!
const otherFile = makeEvidenceRef('file', 'D:/x/b.ts', 'v1')!

describe('同源回声', () => {
  it('不同发言人引用同一份材料 → 命中', () => {
    const shared = detectSharedSources([
      { key: 'B1', lane: 'B', text: 'A', owners: ['敏敏'], evidenceRefs: [sameFile] },
      { key: 'B2', lane: 'B', text: 'B', owners: ['淇淇'], evidenceRefs: [sameFile] },
    ])
    expect(shared).toHaveLength(1)
    expect(shared[0]?.clusters).toEqual(['B1', 'B2'])
    expect(shared[0]?.owners).toEqual(['敏敏', '淇淇'])
  })

  it('同一个人反复引用同一份材料 → 不算回声', () => {
    const shared = detectSharedSources([
      { key: 'B1', lane: 'B', text: 'A', owners: ['敏敏'], evidenceRefs: [sameFile] },
      { key: 'B2', lane: 'B', text: 'B', owners: ['敏敏'], evidenceRefs: [sameFile] },
    ])
    expect(shared).toHaveLength(0)
  })

  it('同一簇内复用不算回声（需要至少两个簇）', () => {
    const shared = detectSharedSources([
      { key: 'B1', lane: 'B', text: 'A', owners: ['敏敏', '淇淇'], evidenceRefs: [sameFile] },
    ])
    expect(shared).toHaveLength(0)
  })

  it('不同材料不算回声', () => {
    const shared = detectSharedSources([
      { key: 'B1', lane: 'B', text: 'A', owners: ['敏敏'], evidenceRefs: [sameFile] },
      { key: 'B2', lane: 'B', text: 'B', owners: ['淇淇'], evidenceRefs: [otherFile] },
    ])
    expect(shared).toHaveLength(0)
  })

  it('D 栏（能力自述）不参与', () => {
    const shared = detectSharedSources([
      { key: 'D1', lane: 'D', text: 'A', owners: ['敏敏'], evidenceRefs: [sameFile] },
      { key: 'B1', lane: 'B', text: 'B', owners: ['淇淇'], evidenceRefs: [sameFile] },
    ])
    expect(shared).toHaveLength(0)
  })

  it('echoClusterKeys 把涉及的簇摊平', () => {
    const keys = echoClusterKeys([
      { sourceKey: 's1', ref: 'd:/x/a.ts', clusters: ['B1', 'B2'], owners: ['敏敏', '淇淇'] },
    ])
    expect([...keys].sort()).toEqual(['B1', 'B2'])
  })
})

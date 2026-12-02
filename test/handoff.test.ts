import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ImService } from '../src/core/index.ts'
import { buildConsensusState, type ConsensusDraft, type ConsensusFact } from '../src/core/consensus.ts'
import { nodeSink } from '../src/core/workspace-node.ts'
import type { Fact, Speaker } from '../src/core/types.ts'

async function seed() {
  const root = await mkdtemp(join(tmpdir(), 'dshim-handoff-'))
  const im = new ImService(undefined, undefined, undefined, nodeSink)
  const pm = im.createPersona({
    name: '产品经理',
    avatar: '产',
    personality: '挑需求',
    duties: ['需求'],
    proactiveDm: false,
    model: 'mock',
    defaultActivity: 'review',
  })
  const group = im.createGroup('方案评审', [pm.id], root)
  return { im, group, root }
}

const consensusFacts: ConsensusFact[] = [
  { factId: 'f1', eventSeq: 1, kind: 'decision', owner: '用户', text: '采用 A 方案', sourceMessageSeq: 1 },
  { factId: 'f2', eventSeq: 2, kind: 'stance', owner: '敏敏', text: 'A 方案会拖慢', sourceMessageSeq: 2 },
  { factId: 'f3', eventSeq: 3, kind: 'stance', owner: '淇淇', text: 'B 方案更快', sourceMessageSeq: 3 },
]

const draft: ConsensusDraft = {
  clusters: [
    { key: 'A1', lane: 'A', kind: '决定', text: '采用 A 方案', factIds: ['f1'] },
    { key: 'B1', lane: 'B', kind: '立场', text: 'A 方案会拖慢', factIds: ['f2'] },
    {
      key: 'B2',
      lane: 'B',
      kind: '立场',
      text: 'B 方案更快',
      factIds: ['f3'],
      status: 'superseded',
      supersededByKey: 'B1',
      supersededReason: '实测 p95 更差',
    },
  ],
}

function factRows(): Fact[] {
  return [
    { factId: 'f1', kind: 'decision', text: '采用 A 方案', owner: '用户', source: 'user', confidence: 1, seq: 1, at: 1 },
    { factId: 'f2', kind: 'stance', text: 'A 方案会拖慢', owner: '敏敏', source: 'persona', confidence: 0.8, seq: 2, at: 2 },
    { factId: 'f3', kind: 'stance', text: 'B 方案更快', owner: '淇淇', source: 'persona', confidence: 0.8, seq: 3, at: 3 },
  ]
}

describe('增量汇总（自由聊天）', () => {
  it('满 3 轮自动落一版，不用手动点', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dshim-auto-'))
    const speaker: Speaker = { async complete() { return { text: '观点' } } }
    const im = new ImService(speaker, undefined, undefined, nodeSink)
    const pm = im.createPersona({
      name: '产品经理', avatar: '产', personality: '挑需求', duties: ['需求'],
      proactiveDm: false, model: 'mock', defaultActivity: 'review',
    })
    const group = im.createGroup('聊天群', [pm.id], root)
    for (const text of ['一', '二', '三']) await im.sendUser(group.id, `@产品经理 ${text}`)

    const dest = join(root, '.dsh-im', group.id, '本轮汇总.md')
    let body = ''
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try {
        body = await readFile(dest, 'utf8')
        if (body) break
      } catch {
        // 自动汇总还在飞，等一小会儿
      }
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    expect(body).toContain('本轮汇总')
    expect(body).toContain('> 基于 consensus')
  })
})

describe('汇总交班', () => {
  it('按本轮整理成结论 / 未决项 / 证据引用 / 被否选项 + 裁决', async () => {
    const { im, group, root } = await seed()
    const built = buildConsensusState(consensusFacts, draft, { mode: 'legacy' })
    expect(built.ok).toBe(true)
    const thread = im.state.threads.find((item) => item.id === group.id)!
    thread.facts = factRows()
    thread.consensusState = built.state

    const dest = await im.requestSummary(group.id)
    const file = await readFile(dest, 'utf8')

    expect(file).toContain('## 结论')
    expect(file).toContain('采用 A 方案')
    expect(file).toContain('依据：采用 A 方案')
    expect(file).toContain('## 未决项')
    expect(file).toContain('单源')
    expect(file).toContain('## 证据引用')
    expect(file).toContain('## 被否选项')
    expect(file).toContain('实测 p95 更差')
    expect(file).toContain('## 裁决')
  })

  it('版本化落盘：写 本轮汇总-r{n}.md，并带「与上一版相比」', async () => {
    const { im, group, root } = await seed()
    const thread = im.state.threads.find((item) => item.id === group.id)!
    thread.facts = factRows()

    const first = buildConsensusState(consensusFacts, draft, { mode: 'legacy' }).state!
    thread.consensusState = first
    const dest = await im.requestSummary(group.id)
    const body = await readFile(dest, 'utf8')
    expect(body).toContain('> 基于 consensus-v1:')
    expect(body).toContain('## 与上一版相比')
    expect(body).toContain('第一版')
    const versioned = await readFile(join(root, '.dsh-im', group.id, '本轮汇总-r0.md'), 'utf8')
    expect(versioned).toBe(body)

    // B1 从 active 改判为 candidate → 第二版应写出「改判」
    const changedDraft: ConsensusDraft = {
      clusters: draft.clusters.map((cluster) => (
        cluster.key === 'B1' ? { ...cluster, status: 'candidate' as const } : cluster
      )),
    }
    thread.consensusState = buildConsensusState(consensusFacts, changedDraft, { mode: 'legacy' }).state!
    const dest2 = await im.requestSummary(group.id)
    const body2 = await readFile(dest2, 'utf8')
    expect(body2).toContain('改判')
    expect(body2).toContain('active → candidate')
  })

  it('没有群共识时退回发言记录，并明确说不是结论', async () => {
    const { im, group } = await seed()
    const dest = await im.requestSummary(group.id)
    const file = await readFile(dest, 'utf8')
    expect(file).toContain('尚未整理成共识')
    expect(file).toContain('不要当作结论使用')
  })
})

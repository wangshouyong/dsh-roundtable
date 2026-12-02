import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ImService } from '../src/core/index.ts'
import { nodeSink } from '../src/core/workspace-node.ts'
import { nextDebatePhase } from '../src/core/types.ts'
import type { Speaker } from '../src/core/types.ts'

const passingSpeaker: Speaker = {
  async complete() {
    return { text: 'PASS：没有增量', pass: true }
  },
}

async function seed() {
  const root = await mkdtemp(join(tmpdir(), 'dshim-debate-'))
  const im = new ImService(passingSpeaker, undefined, undefined, nodeSink)
  const pm = im.createPersona({
    name: '产品经理',
    avatar: '产',
    personality: '挑需求',
    duties: ['需求'],
    proactiveDm: false,
    model: 'mock',
    defaultActivity: 'review',
  })
  const group = im.createGroup('辩论群', [pm.id], root)
  return { im, group }
}

describe('辩论阶段机', () => {
  it('立论 → 反驳 → 收敛 → 结束', () => {
    expect(nextDebatePhase('opening')).toBe('rebuttal')
    expect(nextDebatePhase('rebuttal')).toBe('closing')
    expect(nextDebatePhase('closing')).toBeUndefined()
  })
})

describe('开一轮（显式入口）', () => {
  it('不再伪造「你：开始评审」的用户消息', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dshim-round-'))
    const speaker: Speaker = { async complete() { return { text: '我的观点' } } }
    const im = new ImService(speaker, undefined, undefined, nodeSink)
    const pm = im.createPersona({
      name: '产品经理', avatar: '产', personality: '挑需求', duties: ['需求'],
      proactiveDm: false, model: 'mock', defaultActivity: 'review',
    })
    const group = im.createGroup('评审群', [pm.id], root)
    await im.startRound(group.id)

    const texts = group.messages.map((message) => message.text)
    expect(texts).not.toContain('开始评审')
    expect(texts.some((text) => text.includes('本轮开始'))).toBe(true)
    expect(group.roundMode).toBe('idle')
    expect(texts.some((text) => text.includes('我的观点'))).toBe(true)
  })
})

describe('辩论模式', () => {
  it('默认关闭：新群里没有 debate 状态', async () => {
    const { group } = await seed()
    expect(group.debate).toBeUndefined()
  })

  it('全员弃权：没有异议也没有新证据，反驳之后直接收敛，不再空跑一轮', async () => {
    const { im, group } = await seed()
    await im.startDebate(group.id)
    const texts = group.messages.map((message) => message.text).join('\n')
    expect(texts).toContain('立论阶段')
    expect(texts).toContain('反驳阶段')
    expect(texts).toContain('没有新异议')
    expect(texts).not.toContain('收敛阶段')
    expect(group.debate).toBeUndefined()
  })

  it('有人提出异议时，才继续走收敛阶段', async () => {
    const replies = ['我的主张', '但是我不同意这条', '我的定论']
    const speaker: Speaker = {
      async complete() {
        return { text: replies.shift() ?? '无异议' }
      },
    }
    const root = await mkdtemp(join(tmpdir(), 'dshim-debate2-'))
    const im = new ImService(speaker, undefined, undefined, nodeSink)
    const pm = im.createPersona({
      name: '产品经理', avatar: '产', personality: '挑需求', duties: ['需求'],
      proactiveDm: false, model: 'mock', defaultActivity: 'review',
    })
    const group = im.createGroup('辩论群2', [pm.id], root)
    await im.startDebate(group.id)
    const texts = group.messages.map((message) => message.text).join('\n')
    expect(texts).toContain('收敛阶段')
    expect(group.debate).toBeUndefined()
  })

  it('中途可以手动结束', async () => {
    const { im, group } = await seed()
    group.debate = { phase: 'rebuttal', round: 2, startedAt: Date.now() }
    im.stopDebate(group.id)
    expect(group.debate).toBeUndefined()
    expect(group.messages.at(-1)?.text).toContain('回到自由聊天')
  })
})

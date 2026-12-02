import { describe, expect, it } from 'vitest'
import { BoundModelSpeaker } from '../src/core/runtime.ts'
import type { ModelTransport } from '../src/core/runtime.ts'

function speakerWith(replies: string[]) {
  const calls: { role: string; content: string }[][] = []
  const transport: ModelTransport = {
    async complete(input) {
      calls.push(input.messages.map((message) => ({ role: message.role, content: String(message.content) })))
      return replies.shift() ?? ''
    },
  }
  return { speaker: new BoundModelSpeaker(transport), calls }
}

const req = {
  threadId: 't1',
  threadTitle: '测试群',
  facts: [{ factId: 'f1', owner: '敏敏', kind: 'stance', text: '方案 A 更稳' }],
  persona: { model: 'm', provider: 'p' },
} as never

const good = '{"clusters":[{"key":"B1","lane":"B","kind":"立场","text":"方案 A 更稳","factIds":["f1"]}]}'

describe('curator 结构化输出重试', () => {
  it('第一次不合法 → 带错误重试一次并成功', async () => {
    const { speaker, calls } = speakerWith(['这不是 JSON', good])
    const draft = await speaker.curate(req)
    expect(draft.clusters).toHaveLength(1)
    expect(calls).toHaveLength(2)
    // 第二次必须把错误说明带上，而不是重新掷骰子
    expect(calls[1]).toHaveLength(3)
    expect(calls[1][2]?.content).toContain('上一次输出不合法')
  })

  it('第一次就合法 → 不重试', async () => {
    const { speaker, calls } = speakerWith([good])
    await speaker.curate(req)
    expect(calls).toHaveLength(1)
  })

  it('两次都不合法 → 抛错，且错误里带原因', async () => {
    const { speaker, calls } = speakerWith(['坏', '还是坏'])
    await expect(speaker.curate(req)).rejects.toThrow(/已重试一次/)
    expect(calls).toHaveLength(2)
  })
})

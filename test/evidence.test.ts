import { describe, expect, it } from 'vitest'
import {
  changedSources,
  dedupeEvidence,
  evidenceFromToolCall,
  independentSourceCount,
  isSameObservation,
  isSameSource,
  makeEvidenceRef,
  mergeEvidence,
  normalizeEvidenceRef,
} from '../src/core/evidence.ts'

describe('evidence 归一化与来源身份', () => {
  it('同一文件的不同写法算同一份来源', () => {
    const a = makeEvidenceRef('file', 'D:\\new_test\\team\\src\\core\\facts.ts')
    const b = makeEvidenceRef('file', 'd:/new_test/team/src/core/facts.ts')
    const c = makeEvidenceRef('file', './D:/new_test/team/src/core//facts.ts')
    expect(a?.sourceKey).toBe(b?.sourceKey)
    expect(b?.sourceKey).toBe(c?.sourceKey)
    expect(independentSourceCount([a!, b!, c!])).toBe(1)
  })

  it('不同文件是不同来源', () => {
    const refs = [
      makeEvidenceRef('file', 'D:/new_test/team/src/core/facts.ts')!,
      makeEvidenceRef('file', 'D:/new_test/team/src/core/consensus.ts')!,
    ]
    expect(independentSourceCount(refs)).toBe(2)
  })

  it('同一文件改了内容：来源不变、观察变了', () => {
    const old = makeEvidenceRef('file', 'D:/x/a.ts', 'hash-old')!
    const next = makeEvidenceRef('file', 'D:/x/a.ts', 'hash-new')!
    expect(isSameSource(old, next)).toBe(true)
    expect(isSameObservation(old, next)).toBe(false)
    expect(independentSourceCount([old, next])).toBe(1)
    expect(dedupeEvidence([old, next])).toHaveLength(2)
    expect(changedSources([old, next])).toEqual([old.sourceKey])
  })

  it('同内容重复观察只留一条', () => {
    const one = makeEvidenceRef('file', 'D:/x/a.ts', 'hash')!
    const two = makeEvidenceRef('file', 'd:/X/A.ts', 'hash')!
    expect(dedupeEvidence([one, two])).toHaveLength(1)
    expect(changedSources([one, two])).toEqual([])
  })

  it('URL 去掉锚点后同源，保留查询串', () => {
    const a = makeEvidenceRef('url', 'https://example.com/a?x=1#frag')
    const b = makeEvidenceRef('url', 'https://example.com/a?x=1')
    const c = makeEvidenceRef('url', 'https://example.com/a?x=2')
    expect(a?.sourceKey).toBe(b?.sourceKey)
    expect(b?.sourceKey).not.toBe(c?.sourceKey)
  })

  it('命令折叠空白，同一命令重跑算同一来源', () => {
    const a = makeEvidenceRef('command', 'npm   run gate')
    const b = makeEvidenceRef('command', ' npm run gate ')
    expect(a?.sourceKey).toBe(b?.sourceKey)
  })

  it('命令退出码不同算不同观察', () => {
    const pass = makeEvidenceRef('command', 'npm run gate', 'exit:0')!
    const fail = makeEvidenceRef('command', 'npm run gate', 'exit:1')!
    expect(isSameSource(pass, fail)).toBe(true)
    expect(isSameObservation(pass, fail)).toBe(false)
  })

  it('空串不产生证据', () => {
    expect(makeEvidenceRef('file', '   ')).toBeUndefined()
    expect(normalizeEvidenceRef('file', '')).toBe('')
  })
})

describe('相对路径归一（实测抓到的 bug）', () => {
  it('带 root 时，相对路径与绝对路径算出同一个来源', async () => {
    const { makeEvidenceRef } = await import('../src/core/evidence.ts')
    const abs = makeEvidenceRef('file', 'D:/new_test/team/src/core/a.ts', 'h', 'D:/new_test/team')!
    const rel = makeEvidenceRef('file', 'src/core/a.ts', 'h', 'D:/new_test/team')!
    expect(rel.sourceKey).toBe(abs.sourceKey)
    expect(rel.ref).toBe('d:/new_test/team/src/core/a.ts')
  })

  it('不带 root 时相对路径各自成源——这正是要避免的', async () => {
    const { makeEvidenceRef } = await import('../src/core/evidence.ts')
    const abs = makeEvidenceRef('file', 'D:/new_test/team/src/core/a.ts', 'h')!
    const rel = makeEvidenceRef('file', 'src/core/a.ts', 'h')!
    expect(rel.sourceKey).not.toBe(abs.sourceKey)
  })

  it('工具调用透传 root', async () => {
    const { evidenceFromToolCall } = await import('../src/core/evidence.ts')
    const refs = evidenceFromToolCall('read_file', { path: 'src/core/a.ts' }, { root: 'D:/x' })
    expect(refs[0]?.ref).toBe('d:/x/src/core/a.ts')
  })
})

describe('空结果不算证据（实测抓到）', () => {
  it('读不存在的文件 → 没有证据', async () => {
    const { evidenceFromToolCall } = await import('../src/core/evidence.ts')
    const refs = evidenceFromToolCall('read_file', { path: 'src/core/evidence.ts' }, {
      root: 'D:/download/测试',
      result: "ENOENT: no such file or directory, open 'D:/download/测试/src/core/evidence.ts'",
    })
    expect(refs).toEqual([])
  })

  it('列空目录 / 搜索无命中 → 没有证据', async () => {
    const { evidenceFromToolCall } = await import('../src/core/evidence.ts')
    expect(evidenceFromToolCall('list_dir', { path: '' }, { result: '(空目录)' })).toEqual([])
    expect(evidenceFromToolCall('search_files', { query: 'evidence' }, { result: '没有命中' })).toEqual([])
  })

  it('正文里提到 ENOENT 的文件仍然是证据（真实踩到的误判）', async () => {
    const { evidenceFromToolCall } = await import('../src/core/evidence.ts')
    const refs = evidenceFromToolCall('read_file', { path: 'probe-notes.ts' }, {
      root: 'D:/download/测试',
      result: '/**\n * 探针文件：上一轮测试全部 ENOENT，这条注释提到了错误码。\n */\nexport const X = 1\n',
    })
    expect(refs).toHaveLength(1)
  })

  it('真的读到内容 → 有证据', async () => {
    const { evidenceFromToolCall } = await import('../src/core/evidence.ts')
    const refs = evidenceFromToolCall('read_file', { path: 'a.ts' }, { root: 'D:/x', result: 'export const A = 1' })
    expect(refs).toHaveLength(1)
  })
})

describe('证据新鲜度复核', () => {
  it('内容一致 → fresh', async () => {
    const { verifyEvidenceFreshness } = await import('../src/core/evidence.ts')
    const ref = makeEvidenceRef('file', 'D:/x/a.ts', 'h1')!
    const result = verifyEvidenceFreshness([ref], new Map([[ref.sourceKey, 'h1']]))
    expect(result.fresh).toHaveLength(1)
    expect(result.stale).toHaveLength(0)
  })

  it('内容变了 → stale', async () => {
    const { verifyEvidenceFreshness } = await import('../src/core/evidence.ts')
    const ref = makeEvidenceRef('file', 'D:/x/a.ts', 'h1')!
    const result = verifyEvidenceFreshness([ref], new Map([[ref.sourceKey, 'h2']]))
    expect(result.stale).toHaveLength(1)
    expect(result.fresh).toHaveLength(0)
  })

  it('读不到 ≠ 变了：算 unknown', async () => {
    const { verifyEvidenceFreshness } = await import('../src/core/evidence.ts')
    const ref = makeEvidenceRef('file', 'D:/x/a.ts', 'h1')!
    const result = verifyEvidenceFreshness([ref], new Map([[ref.sourceKey, undefined]]))
    expect(result.unknown).toHaveLength(1)
    expect(result.stale).toHaveLength(0)
  })

  it('没记内容摘要的证据无法复核，也只能算 unknown', async () => {
    const { verifyEvidenceFreshness } = await import('../src/core/evidence.ts')
    const ref = makeEvidenceRef('file', 'D:/x/a.ts')!
    const result = verifyEvidenceFreshness([ref], new Map([[ref.sourceKey, 'h1']]))
    expect(result.unknown).toHaveLength(1)
  })
})

describe('evidenceFromToolCall 映射', () => {
  it('读取类工具产出文件证据', () => {
    const refs = evidenceFromToolCall('read_file', { path: 'D:/x/a.ts' }, { contentHash: 'abc' })
    expect(refs).toHaveLength(1)
    expect(refs[0]?.kind).toBe('file')
    expect(refs[0]?.ref).toBe('d:/x/a.ts')
    expect(refs[0]?.contentHash).toBe('abc')
  })

  it('列目录不产生证据（导航不是材料）', () => {
    // 实测教训：三个人各 list_dir("")，凭空多出三个"独立来源"——那是工作区目录本身。
    expect(evidenceFromToolCall('list_dir', { dir: 'D:/x' })).toEqual([])
  })

  it('搜索不产生证据（命中与否都不算材料）', () => {
    expect(evidenceFromToolCall('search_files', { query: 'TODO', path: 'D:/x' })).toEqual([])
  })

  it('跑检查产出命令证据', () => {
    const refs = evidenceFromToolCall('run_check', { command: 'npm run gate' })
    expect(refs[0]?.kind).toBe('command')
  })

  it('浏览器导航产出 URL 证据', () => {
    const refs = evidenceFromToolCall('bcdp_navigate', { url: 'https://a.b/c' })
    expect(refs[0]?.kind).toBe('url')
  })

  it('写文件/读记忆/生图都不算证据', () => {
    expect(evidenceFromToolCall('write_file', { path: 'D:/x/a.md' })).toEqual([])
    expect(evidenceFromToolCall('memory_search', { query: '上次结论' })).toEqual([])
    expect(evidenceFromToolCall('mcp__magpie-image__generate_image', { prompt: 'x' })).toEqual([])
  })

  it('失败的工具调用不产生证据', () => {
    expect(evidenceFromToolCall('read_file', { path: 'D:/x/a.ts' }, { ok: false })).toEqual([])
  })

  it('参数非法时安全返回空数组', () => {
    expect(evidenceFromToolCall('read_file', 'not json')).toEqual([])
    expect(evidenceFromToolCall('read_file', undefined)).toEqual([])
    expect(evidenceFromToolCall('read_file', {})).toEqual([])
    expect(evidenceFromToolCall('read_file', { path: 42 })).toEqual([])
  })
})

describe('evidence 去重与合并', () => {
  it('去重保序', () => {
    const a = makeEvidenceRef('file', 'D:/x/a.ts')!
    const b = makeEvidenceRef('file', 'D:/x/b.ts')!
    const a2 = makeEvidenceRef('file', 'd:\\x\\A.ts')!
    expect(dedupeEvidence([a, b, a2]).map((ref) => ref.ref)).toEqual(['d:/x/a.ts', 'd:/x/b.ts'])
  })

  it('合并多轮证据后按独立来源计数', () => {
    const round1 = [makeEvidenceRef('file', 'D:/x/a.ts')!]
    const round2 = [makeEvidenceRef('file', 'D:/X/A.ts')!, makeEvidenceRef('command', 'npm run gate')!]
    expect(mergeEvidence(round1, round2)).toHaveLength(2)
    expect(independentSourceCount(mergeEvidence(round1, round2))).toBe(2)
  })

  it('同一份文件在两轮里各读一次：独立来源仍是 1', () => {
    const round1 = [makeEvidenceRef('file', 'D:/x/a.ts', 'v1')!]
    const round2 = [makeEvidenceRef('file', 'D:/x/a.ts', 'v1')!]
    expect(independentSourceCount(mergeEvidence(round1, round2))).toBe(1)
  })
})

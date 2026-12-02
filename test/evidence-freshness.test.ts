import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { currentHashesFor, fileDigest, withFileDigests } from '../src/host/evidence-freshness.ts'
import { makeEvidenceRef } from '../src/core/evidence.ts'

async function seed() {
  const root = await mkdtemp(join(tmpdir(), 'dshim-fresh-'))
  const file = join(root, 'a.ts')
  await writeFile(file, 'export const A = 1', 'utf8')
  return { root, file }
}

describe('证据新鲜度（宿主侧）', () => {
  it('读得到 → 摘要稳定且可比较', async () => {
    const { root, file } = await seed()
    const one = await fileDigest(file, root)
    const two = await fileDigest(file, root)
    expect(one).toBeTruthy()
    expect(one).toBe(two)
  })

  it('内容变了 → 摘要变（这才是过期）', async () => {
    const { root, file } = await seed()
    const before = await fileDigest(file, root)
    await writeFile(file, 'export const A = 2', 'utf8')
    const after = await fileDigest(file, root)
    expect(after).not.toBe(before)
  })

  it('文件没了 / 出工作区 → undefined（未知，不等于过期）', async () => {
    const { root, file } = await seed()
    expect(await fileDigest(join(root, 'missing.ts'), root)).toBeUndefined()
    expect(await fileDigest(file, join(root, 'other-root'))).toBeUndefined()
  })

  it('withFileDigests 用文件内容重算摘要', async () => {
    const { root, file } = await seed()
    const stale = makeEvidenceRef('file', file, 'wrong-hash')!
    const [ref] = await withFileDigests([stale], root)
    expect(ref.contentHash).toBeTruthy()
    expect(ref.contentHash).not.toBe('wrong-hash')
  })

  it('currentHashesFor 按 sourceKey 回报当前摘要', async () => {
    const { root, file } = await seed()
    const ref = makeEvidenceRef('file', file, 'x')!
    const hashes = await currentHashesFor([ref], root)
    expect(hashes[ref.sourceKey]).toBe(await fileDigest(file, root))
  })
})

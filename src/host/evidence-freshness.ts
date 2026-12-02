/**
 * 证据新鲜度：按 sourceKey 回读材料当前的内容摘要。
 *
 * 为什么必须在宿主做：core 不做 IO，而且"读文件"要受工作区围栏约束——
 * 让渲染进程直接读盘等于绕过围栏。
 *
 * 口径：
 * - 只处理 kind='file' 且 ref 落在工作区内的；出界视为"读不到"（undefined），不是过期；
 * - 摘要算法与采集时**完全一致**（同一份文件 → 同一个 digest），否则会把所有证据判成过期。
 */
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { makeEvidenceRef, type EvidenceRef } from '../core/evidence.ts'
import { stableHash } from '../core/receipt.ts'

/** 内容摘要：与采集侧同一算法。 */
export function digestOfText(text: string): string {
  return stableHash(text).split(':').at(-1)?.slice(0, 16) ?? ''
}

/** 读文件算摘要；读不到返回 undefined（= unknown，不是 stale）。 */
export async function fileDigest(path: string, root?: string): Promise<string | undefined> {
  const target = resolve(path)
  if (root) {
    const base = resolve(root)
    const inside = target.toLowerCase().startsWith(base.toLowerCase() + sep) || target.toLowerCase() === base.toLowerCase()
    if (!inside) return undefined
  }
  try {
    return digestOfText(await readFile(target, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * 把一组证据的 contentHash 换成"读文件算出来的摘要"。
 * 采集时就用它，保证与后续复核同一口径。
 */
export async function withFileDigests(refs: readonly EvidenceRef[], root?: string): Promise<EvidenceRef[]> {
  const out: EvidenceRef[] = []
  for (const ref of refs) {
    if (ref.kind !== 'file') {
      out.push(ref)
      continue
    }
    const digest = await fileDigest(ref.ref, root)
    out.push(digest ? makeEvidenceRef('file', ref.ref, digest)! : makeEvidenceRef('file', ref.ref)!)
  }
  return out
}

/** 新鲜度复核：返回 sourceKey → 当前摘要（读不到为 undefined）。 */
export async function currentHashesFor(
  refs: readonly EvidenceRef[],
  root?: string,
): Promise<Record<string, string | undefined>> {
  const out: Record<string, string | undefined> = {}
  for (const ref of refs) {
    if (ref.kind !== 'file') continue
    if (ref.sourceKey in out) continue
    out[ref.sourceKey] = await fileDigest(ref.ref, root)
  }
  return out
}

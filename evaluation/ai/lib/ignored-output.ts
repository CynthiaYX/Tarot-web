import { execFileSync } from 'node:child_process'
import { relative, resolve } from 'node:path'

/**
 * 原始模型回答、问题/回答映射和人工评审原件只允许写入 Git 忽略位置。
 * 这里直接向 git 查询路径是否被忽略；目录尚不存在时 git 也会按规则匹配。
 */
export function assertGitIgnoredPath(candidate: string, cwd: string = process.cwd()): string {
  const absolute = resolve(cwd, candidate)
  const relativeToRoot = relative(cwd, absolute)
  try {
    if (relativeToRoot.startsWith('..')) throw new Error('outside repository')
    execFileSync('git', ['-C', cwd, 'check-ignore', '-q', '--', relativeToRoot], { stdio: 'ignore' })
  } catch {
    throw new Error(
      `拒绝写入未忽略路径：${candidate}。原始回答、答案映射和人工评审原件只能写入 Git 忽略目录（例如 evaluation/ai/.local/）。`,
    )
  }
  return absolute
}

// shared/check-env.ts — 环境检查工具

const MINIMUM_NODE_MAJOR = 24

/**
 * 断言 Node.js 版本满足最低要求
 *
 * @param minMajor - 最低的主版本号
 * @throws 当 Node.js 版本低于要求时终止进程
 */
export function assertNodeVersion(minMajor = MINIMUM_NODE_MAJOR): void {
  const major = Number(process.versions.node.split('.')[0])
  if (Number.isFinite(major) && major < minMajor) {
    process.stderr.write(
      `Node.js ${minMajor}.0.0 or newer is required. (current: v${process.versions.node})\n\n`,
    )
    process.exit(1)
  }
}

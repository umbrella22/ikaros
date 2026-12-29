/* eslint-disable no-console */
import {
  type RspackPluginInstance,
  type Compiler,
  rspack,
  type StatsCompilation,
  Stats,
} from '@rspack/core'
import chalk from 'chalk'
import os from 'node:os'
import prettyBytes from 'pretty-bytes'
import EasyTable from 'easy-table'
import cliCursor from 'cli-cursor'

import path from 'node:path'
import process from 'node:process'
import { isArray } from 'es-toolkit/compat'
import type { BuildPlan } from '../build-plan'
import { name, version } from '../../../package.json'

const cliPackageJson = { name, version }
const PLUGIN_NAME = '@rspack/ikaros-stats-plugin'
const black = chalk.hex('#222222')

/** 进度插件 */
export default class StatsPlugin implements RspackPluginInstance {
  private compiler!: Compiler

  private startCompileHrtime: ReturnType<typeof process.hrtime> | undefined =
    undefined

  private isDev?: boolean

  constructor(
    private readonly plan?: Pick<BuildPlan, 'entries' | 'log' | 'output'>,
  ) {}

  public apply(compiler: Compiler): void {
    this.compiler = compiler

    this.isDev = compiler.options.mode === 'development'

    new rspack.ProgressPlugin().apply(compiler)

    cliCursor.hide()
    this.registerCursorRestore()

    if (this.isDev) {
      this.initDevHook()
    } else {
      this.initProdHook()
    }
  }

  /** 更开始计时 */
  private updateStartCompileTime() {
    this.startCompileHrtime = process.hrtime()
  }

  /** 获取结束时间 */
  private getCurrentEndCompileTime() {
    const end = process.hrtime(this.startCompileHrtime)
    return (end[0] * 1e9 + end[1]) / 1e6
  }

  private registerCursorRestore(): void {
    this.compiler.cache.hooks.shutdown.tap(PLUGIN_NAME, () => {
      cliCursor.show()
    })
  }

  private getError(stats: StatsCompilation) {
    const { errors, errorsCount = 0 } = stats

    if (!errors || errorsCount === 0) return

    return errors
      .map((item) => `${black.bgRed(' ERROR ')} ${item.message.trim()}`)
      .join('\n\n')
  }

  private getWarn(stats: StatsCompilation) {
    const { warnings, warningsCount = 0 } = stats

    if (!warnings || warningsCount === 0) return

    return warnings
      .map((item) => `${black.bgYellow(' WARN ')} ${item.message.trim()}`)
      .join('\n\n')
  }

  /**
   * 从 stats.logging 中提取 infrastructure logger 的警告信息
   */
  private getInfraWarnings(stats: StatsCompilation) {
    const { logging } = stats
    if (!logging) return

    const messages: string[] = []
    for (const [source, logEntry] of Object.entries(logging)) {
      for (const entry of logEntry.entries) {
        if (entry.type === 'warn') {
          const msg = (entry.args ?? [entry.message]).join(' ')
          messages.push(`${black.bgYellow(' WARN ')} [${source}] ${msg}`)
        }
      }
    }
    if (messages.length === 0) return
    return messages.join('\n')
  }

  /**
   * 结束语
   */
  private getEndTips(stats: StatsCompilation, time: number) {
    const { gray, cyan, red, green, yellow } = chalk
    const { errorsCount = -1, warningsCount = -1 } = stats

    const timer = ((time as number) / 1000).toFixed(2)

    if (errorsCount > 0) {
      return gray(
        `${cyan(cliPackageJson.name)} compiled with${red(
          ` ${errorsCount} error`,
        )}`,
      )
    }

    if (warningsCount > 0) {
      return gray(
        `compile ${green('success')} and with ${yellow(
          `${warningsCount} warning`,
        )}, time: ${timer}s`,
      )
    }

    return gray(`compile ${green('success')}, time: ${timer}s.`)
  }

  /**
   * 获取资源表格
   */
  private getTableInfo(stats: StatsCompilation) {
    const { assets } = stats

    if (!assets || assets.length === 0) return
    const visibleAssets = assets.filter((asset) => !asset.info?.development)

    if (visibleAssets.length === 0) return

    const table = new EasyTable()
    const isGzip = this.plan?.output.gzip ?? false

    let sizeTotal = 0
    let gzipTotal = 0
    let ignored = false

    for (let i = 0; i < visibleAssets.length; i++) {
      const { name, size, related } = visibleAssets[i]

      const gzipAsset =
        isGzip && isArray(related)
          ? related.find((item) => item.type === 'gzipped')
          : undefined
      const gzip = gzipAsset?.size ?? 0

      sizeTotal += size
      gzipTotal += gzip

      if (
        visibleAssets.length > 20 &&
        i >= 4 &&
        i < visibleAssets.length - 1 - 4
      ) {
        if (!ignored) {
          ignored = true
          table.cell('name', '....')
          table.cell('size', '....')
          if (isGzip) table.cell('gzip', '....')
          table.newRow()
        }
        continue
      }

      table.cell('name', name)
      table.cell('size', prettyBytes(size))
      if (isGzip) table.cell('gzip', prettyBytes(gzip))

      table.newRow()
    }

    table.pushDelimeter()

    table.cell('name', `There are ${visibleAssets.length} files`)
    table.cell('size', prettyBytes(sizeTotal))
    if (isGzip) table.cell('gzip', prettyBytes(gzipTotal))

    table.newRow()

    return chalk.cyan.dim(table.toString().trim())
  }

  /**
   * 获取ip
   */
  private getHostList() {
    const { plan, compiler } = this
    const { devServer } = compiler.options
    // Electron main and preload run in watch mode without an HTTP server.
    if (!devServer) return []

    const userPort = Number(devServer.port)
    if (!Number.isInteger(userPort) || userPort < 1 || userPort > 65535) {
      return []
    }
    const userHttps =
      devServer.server === 'https' || typeof devServer.server === 'object'

    let hosts: string[] = []
    let urlPath = ''
    const networks = Object.values(os.networkInterfaces())

    if (plan) {
      urlPath = plan.output.base
      if (!urlPath || urlPath === 'auto') {
        urlPath = '/'
      }

      const firstPage = Object.keys(plan.entries)[0]
      if (firstPage && firstPage !== 'index') {
        urlPath = path.join(urlPath, `${firstPage}.html`)
      } else if (!urlPath.endsWith('/')) {
        urlPath += '/'
      }
    }

    for (const item of networks) {
      const { address } = item?.find((net) => net.family === 'IPv4') || {}
      if (!address) continue
      hosts.push(address)
    }

    hosts.sort((a, b) => {
      const as = a.split('.')
      const bs = b.split('.')
      for (const [i] of as.entries()) {
        if (as[i] === bs[i]) continue
        return Number(bs[i]) - Number(as[i])
      }
      return 0
    })

    const localIndex = hosts.indexOf('127.0.0.1')
    if (localIndex !== -1) {
      hosts.splice(localIndex, 1)
      hosts.unshift('localhost')
    }

    hosts = hosts.map((item) => {
      if (userHttps) {
        item = `https://${item}`
        if (userPort !== 443) {
          item = item + ':' + userPort
        }
      } else {
        item = 'http://' + item
        if (userPort !== 80) {
          item = item + ':' + userPort
        }
      }
      const url = new URL(urlPath, item)
      return url.href
    })

    return hosts
  }

  /**
   * 开发时
   */
  private initDevHook() {
    const { compiler } = this

    const hosts = this.getHostList()
    const { blue, cyan, gray } = chalk

    compiler.hooks.environment.intercept({
      name: PLUGIN_NAME,
    })

    compiler.hooks.watchRun.intercept({
      name: PLUGIN_NAME,
      call: () => {
        this.updateStartCompileTime()
      },
    })

    compiler.hooks.done.intercept({
      name: PLUGIN_NAME,
      call: (stats: Stats) => {
        if (hosts.length) console.clear()

        const statsJson = stats.toJson({
          preset: 'errors-warnings',
          colors: true,
          logging: 'warn',
          loggingTrace: false,
        })

        const { errorsCount = 0, warningsCount = 0 } = statsJson

        if (errorsCount > 0) {
          console.log(this.getError(statsJson))
          console.log()
        } else {
          if (warningsCount > 0) {
            console.log(this.getWarn(statsJson))
            console.log()
          }

          const infraWarnings =
            this.plan?.log.level === 'quiet'
              ? undefined
              : this.getInfraWarnings(statsJson)
          if (infraWarnings) {
            console.log(infraWarnings)
            console.log()
          }

          if (hosts.length) {
            const { name, version } = cliPackageJson
            let hostTips = `${cyan(`${name} v${version}`)} entry address:\n\n`
            for (const host of hosts) {
              hostTips += blue(`    ${host}\n`)
            }
            console.log(gray(hostTips))
          }
        }

        console.log(this.getEndTips(statsJson, this.getCurrentEndCompileTime()))
        console.log()
      },
    })
  }

  /**
   * 生产时
   */
  private initProdHook() {
    const { compiler } = this

    let statsJson: StatsCompilation

    compiler.hooks.environment.intercept({
      name: PLUGIN_NAME,
      call: () => {
        console.log(chalk.gray('start build...'))
        this.updateStartCompileTime()
      },
    })

    compiler.hooks.done.intercept({
      name: PLUGIN_NAME,
      call: (stats: Stats) => {
        statsJson = stats.toJson({
          preset: 'normal',
          colors: true,
          assetsSort: 'size',
          logging: 'warn',
          loggingTrace: false,
        })
      },
    })

    compiler.cache.hooks.shutdown.intercept({
      name: PLUGIN_NAME,
      done: () => {
        if (!statsJson) {
          return
        }

        const { errorsCount = 0, warningsCount = 0 } = statsJson

        console.log()

        if (errorsCount > 0) {
          console.log(this.getError(statsJson))
          console.log()
        } else {
          if (warningsCount > 0) {
            console.log(this.getWarn(statsJson))
            console.log()
          }

          const infraWarnings =
            this.plan?.log.level === 'quiet'
              ? undefined
              : this.getInfraWarnings(statsJson)
          if (infraWarnings) {
            console.log(infraWarnings)
            console.log()
          }

          console.log(this.getTableInfo(statsJson))
          console.log()
        }

        console.log(this.getEndTips(statsJson, this.getCurrentEndCompileTime()))
      },
    })
  }
}

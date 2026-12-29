import assert from 'node:assert/strict'
import { defineConfig } from '@ikaros-cli/ikaros'
import {
  defineConfig as defineSubpath,
  type UserConfig,
} from '@ikaros-cli/ikaros/config'
import {
  PluginSetMutationError,
  type IkarosPlugin,
} from '@ikaros-cli/ikaros/plugin'
import {
  createBuildPlan,
  type BuildPlan,
  type BundlerAdapter,
  type PlatformAdapter,
} from '@ikaros-cli/ikaros/adapter'
import { loadFederationIndex } from '@ikaros-cli/ikaros/federation'
import {
  adapterApiVersion as viteVersion,
  createViteConfig,
  ViteBundlerAdapter,
} from '@ikaros-cli/ikaros-bundler-vite'
import {
  adapterApiVersion as desktopVersion,
  ElectronDesktopPlatformInstance,
} from '@ikaros-cli/ikaros-platform-desktop-client'
import { react } from '@ikaros-cli/plugin-react'
import { vue } from '@ikaros-cli/plugin-vue'

const version: 4 = viteVersion
const platform: PlatformAdapter = ElectronDesktopPlatformInstance
const adapter: BundlerAdapter<ReturnType<typeof createViteConfig>> =
  new ViteBundlerAdapter()
assert.equal(desktopVersion, version)
assert.equal(platform.name, 'desktopClient')
assert.equal(typeof PluginSetMutationError, 'function')
assert.equal(typeof createBuildPlan, 'function')
assert.equal(typeof loadFederationIndex, 'function')

const plugin: IkarosPlugin = {
  name: 'packed-consumer',
  setup(api) {
    api.modifyBuildPlan((plan: BuildPlan, { plan: current }) => {
      assert.equal(current.id, plan.id)
      assert.equal(plan.app.target, 'mobile')
      assert.equal(plan.log.level, 'quiet')
      if (!adapter.supports(plan)) return
      assert.equal(createViteConfig(plan).logLevel, 'error')
      return { ...plan, output: { ...plan.output, sourceMap: true } }
    })
  },
}

const config: UserConfig = {
  app: { target: 'mobile' },
  log: { level: 'quiet' },
  bundle: { adapter: 'vite' },
  plugins: [react(), vue(), plugin],
}
assert.deepEqual(defineSubpath(config), config)
export default defineConfig(config)

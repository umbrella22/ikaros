import assert from 'node:assert/strict'
import type { BuildPlan } from '@ikaros-cli/ikaros/adapter'
import {
  diffInspectReports,
  inspectConfig,
  redactInspectReport,
  type InspectConfigParams,
  type InspectConfigResult,
  type SerializedInspectValue,
} from '@ikaros-cli/ikaros/testing'

const params: InspectConfigParams = { options: { platform: 'web' } }
const report: InspectConfigResult = await inspectConfig(params)
const schemaVersion: 1 = report.schemaVersion
const plans: Pick<BuildPlan, 'id' | 'bundler' | 'target'>[] = report.buildPlans
const { diagnostics } = report
assert.equal(schemaVersion, 1)
assert.equal(report.outputFile, undefined)
assert.equal(redactInspectReport(report).redacted, true)
assert.deepEqual(diffInspectReports(report, report).changes, [])
assert.equal(plans.length, 1)
for (const { id, bundler, target } of plans) {
  assert.equal(target, 'web')
  assert.equal(bundler, 'vite')
  assert.equal(diagnostics.planBundlers[id], bundler)
  const config: SerializedInspectValue = report.bundlerConfigs[id]
  assert.ok(config && typeof config === 'object' && !Array.isArray(config))
  const build = config.build
  assert.ok(build && typeof build === 'object' && !Array.isArray(build))
  assert.equal(build.sourcemap, true)
  assert.ok(Array.isArray(diagnostics.planCapabilities[id]))
  assert.ok(Array.isArray(diagnostics.planDiagnostics[id]))
  assert.ok(Array.isArray(diagnostics.planProvenance[id]))
}

import type {
  AdapterCapability,
  BuildPlan,
  BuildPlanFederation,
} from '../build-plan/types'
import {
  createProjectRequire,
  missingOptionalDependency,
  resolveOptionalDependency,
} from '../shared/optional-dependency'
import { DEFAULT_BASE_PATH } from '../shared/constants'
import {
  federationConfigBoundary,
  getFederationRole,
  inferredRole,
} from './config'
import { resolveFederationShared } from './shared-contract'

export function federationCapability(
  plan: BuildPlan,
): AdapterCapability | undefined {
  if (
    !plan.federation ||
    (plan.target !== 'web' && plan.target !== 'electron-renderer')
  ) {
    return
  }
  if (plan.bundler !== 'rspack') {
    return {
      id: 'federation',
      status: 'unsupported',
      message: `federation on ${plan.target} requires Rspack. Set bundle.adapter to 'rspack' or remove federation.`,
    }
  }
  if (plan.command === 'build' && plan.library) {
    return {
      id: 'federation',
      status: 'unsupported',
      message: `federation on ${plan.target} requires an application build. Remove library or federation from this build.`,
    }
  }
  return {
    id: 'federation',
    status: 'supported',
    message: `Rspack supports federation on ${plan.target}.`,
  }
}

export function isFederationEnabled(plan: BuildPlan): boolean {
  return federationCapability(plan)?.status === 'supported'
}

export function federationPublicPath(
  plan: BuildPlan,
  nonFederationPublicPath: string,
): string {
  if (!isFederationEnabled(plan)) return nonFederationPublicPath
  // Only an implicit root is relocatable. A hook can set a deployment prefix
  // without touching the flag that records an explicitly configured "/".
  const { base, explicitBase } = plan.output
  if (
    plan.federation?.role === 'host' ||
    explicitBase ||
    base !== DEFAULT_BASE_PATH
  )
    return base
  return 'auto'
}

export async function resolveFederationPlans(
  plans: BuildPlan[],
): Promise<BuildPlan[]> {
  return Promise.all(
    plans.map(async (plan) => {
      const { federation } = plan
      if (!federation || !isFederationEnabled(plan)) return plan
      const input: Partial<BuildPlanFederation> = { ...federation }
      delete input.entryStrategy
      delete input.sharedResolution
      if (inferredRole in federation && federation[inferredRole] === input.role)
        delete input.role
      const { federation: config } = federationConfigBoundary.parse({
        federation: input,
      })
      const sharedResolution = await resolveFederationShared(
        plan.context,
        config,
      )
      const diagnostics = [
        ...plan.diagnostics.filter(
          (diagnostic) => diagnostic.source !== 'federation',
        ),
        ...sharedResolution.diagnostics.map((diagnostic) => ({
          ...diagnostic,
          source: 'federation',
        })),
      ]
      const projectRequire = createProjectRequire(plan.context)
      if (
        !resolveOptionalDependency(
          projectRequire,
          '@module-federation/enhanced/rspack',
        )
      ) {
        diagnostics.push({
          level: 'error',
          source: 'federation',
          message: missingOptionalDependency(
            'federation',
            '@module-federation/enhanced',
          ).message,
        })
      }

      const resolvedFederation: BuildPlanFederation = {
        ...config,
        role: getFederationRole(config),
        sharedResolution,
      }
      const resolvedPlan = {
        ...plan,
        diagnostics,
        federation: resolvedFederation,
      }
      resolvedFederation.entryStrategy = {
        exposes: Boolean(Object.keys(config.exposes ?? {}).length),
        staticNames: Object.keys(config.remotes ?? {}),
        bundledNames:
          plan.command === 'build'
            ? (config.bundleRemotes ?? []).map(({ name }) => name)
            : [],
        publicPath: federationPublicPath(resolvedPlan, plan.output.base),
      }
      return resolvedPlan
    }),
  )
}

export function collectAdapterConfigFiles(plans: BuildPlan[]): string[] {
  const files = new Set<string>()
  for (const plan of plans) {
    const viteConfig = plan.adapterOptions.vite?.configFile
    if (plan.bundler === 'vite' && viteConfig) files.add(viteConfig)

    const contract = plan.federation?.sharedResolution?.contract
    if (
      contract &&
      typeof plan.federation?.sharedContract === 'object' &&
      'file' in plan.federation.sharedContract
    ) {
      files.add(contract.path)
    }
  }
  return [...files]
}

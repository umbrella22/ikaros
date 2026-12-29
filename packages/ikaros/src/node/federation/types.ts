export interface FederationSharedOptions {
  singleton?: boolean
  requiredVersion?: string | false
  strictVersion?: boolean
  eager?: boolean
  import?: string | false
}

export type FederationSharedContract =
  string | { package: string; subpath?: string } | { file: string }

export interface FederationBundleRemote {
  name: string
  from: { dir: string } | { package: string; subpath?: string }
}

export interface FederationConfig {
  name: string
  role?: 'host' | 'remote' | 'dual'
  filename?: string
  exposes?: Record<string, string>
  remotes?: Record<string, string>
  shared?: Record<string, FederationSharedOptions>
  dts?: boolean
  sharedContract?: FederationSharedContract
  strictVersionCheck?: 'warn' | 'error' | 'off'
  bundleRemotes?: FederationBundleRemote[]
}

export const federationContainerName = /^[A-Za-z_$][A-Za-z0-9_$]*$/

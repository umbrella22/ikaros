#!/usr/bin/env node
import { assertNodeVersion } from './dist/shared/check-env.mjs'

assertNodeVersion()
await import('./dist/cli.mjs')

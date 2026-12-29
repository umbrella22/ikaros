import { ref } from 'vue'
import { getInstance } from '@module-federation/enhanced/runtime'
import { loadFederationIndex } from '@ikaros-cli/ikaros/federation'

async function start() {
  const host = getInstance((instance) => instance.name === 'shell')
  if (!host)
    throw new Error('The configured shell federation instance is missing')
  const indexURL = document.querySelector('[name="remote-index"]').content
  const localEntry = document.querySelector('[name="catalog-dev"]')?.content
  const remotes = await loadFederationIndex(indexURL, {
    overrides: localEntry ? { catalog: localEntry } : undefined,
  })
  host.registerRemotes(remotes)
  const catalog = await host.loadRemote('catalog/probe')
  const value = await catalog.read()
  document.querySelector('#result').textContent = [
    value,
    getComputedStyle(document.documentElement)
      .getPropertyValue('--catalog-css')
      .trim(),
    ref === catalog.sharedRef ? 'same-vue' : 'different-vue',
  ].join('|')
}

start().catch((error) => {
  document.querySelector('#result').textContent = 'error: ' + error.message
})

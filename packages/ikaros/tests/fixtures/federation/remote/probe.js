import './color.css'
export { ref as sharedRef } from 'vue'

export async function read() {
  const { value } = await import('./lazy.js')
  return value
}

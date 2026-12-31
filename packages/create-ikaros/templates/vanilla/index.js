import './style.css'

const app = document.getElementById('app')
if (!app) throw new Error('缺少 #app 挂载点')

app.innerHTML = `
  <main>
    <div class="sky" aria-hidden="true"></div>
    <section>
      <p class="stack">Vanilla / __LANGUAGE__</p>
      <h1>Ikaros</h1>
      <p>编辑 <code>src/__APP__</code>，保存后查看变化。</p>
      <div class="actions">
        <button type="button">切换到夜航</button>
        <a href="https://github.com/umbrella22/ikaros/tree/master/packages/ikaros#readme">查看文档 ↗</a>
      </div>
    </section>
  </main>
`

const button = app.querySelector('button')
if (button) {
  button.addEventListener('click', () => {
    const night = app.classList.toggle('night')
    button.textContent = night ? '切换到日间' : '切换到夜航'
  })
}

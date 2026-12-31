import { useState } from 'react'

export default function App() {
  const [night, setNight] = useState(false)

  return (
    <main className={night ? 'night' : ''}>
      <div className="sky" aria-hidden="true"></div>
      <section>
        <p className="stack">React / __LANGUAGE__</p>
        <h1>Ikaros</h1>
        <p>
          编辑 <code>src/__APP__</code>，保存后查看变化。
        </p>
        <div className="actions">
          <button type="button" onClick={() => setNight(!night)}>
            {night ? '切换到日间' : '切换到夜航'}
          </button>
          <a href="https://github.com/umbrella22/ikaros/tree/master/packages/ikaros#readme">
            查看文档 ↗
          </a>
        </div>
      </section>
    </main>
  )
}

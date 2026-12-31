import { createRoot } from 'react-dom/client'
import App from './App'
import './style.css'

const app = document.getElementById('app')
if (!app) throw new Error('缺少 #app 挂载点')
createRoot(app).render(<App />)

import { createRoot } from 'react-dom/client'
import 'antd/dist/reset.css'
import App from './App'
import './styles.css'

const container = document.getElementById('root')
if (!container) throw new Error('无法找到应用挂载节点')

createRoot(container).render(<App />)

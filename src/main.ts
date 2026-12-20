import './ui/styles.css'
import { App, readConfig } from './ui/app'

const root = document.getElementById('app')
if (root) {
  const app = new App(root, readConfig(window.location.search))
  app.start().catch(() => {
    root.textContent = 'The whiteboard could not start. Please reload the page.'
  })
}

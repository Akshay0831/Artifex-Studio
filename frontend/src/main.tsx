import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import { configureStudioStoreExtensions } from './core/useStudioStore'
import { APP_EXTENSIONS } from './features/registry'
import './index.css'
import { registerExtensionTranslations } from './i18n/config'

configureStudioStoreExtensions(APP_EXTENSIONS)
registerExtensionTranslations(APP_EXTENSIONS)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App extensions={APP_EXTENSIONS} />
  </React.StrictMode>,
)

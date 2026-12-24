import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorProvider } from './errorContext'
import GlobalErrorListeners from './GlobalErrorListeners'

// A render/window error should show the error tab, never a white screen.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorProvider>
      <GlobalErrorListeners />
      <App />
    </ErrorProvider>
  </StrictMode>,
)

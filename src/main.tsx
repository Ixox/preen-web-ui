import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './i18n'
import { USE_MIDI_DEVICE, USE_CONSOLE_DEVICE } from './config'
import { registerMidiSynthClient } from './midi/registerMidiSynthClient'
import { registerSerialSynthClient } from './serial/registerSerialSynthClient'
import App from './App.tsx'

if (USE_MIDI_DEVICE) {
  registerMidiSynthClient()
} else if (USE_CONSOLE_DEVICE) {
  registerSerialSynthClient()
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

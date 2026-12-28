import './style.css'
import './favorites.css'
import './alerts.css'
import { openStorage } from './storage.ts'

// Every screen reads its saved data as it is built, so that data has to arrive first.
void openStorage().then(() => import('./main.ts')).then(() => {
  document.querySelector('main')!.inert = false
})

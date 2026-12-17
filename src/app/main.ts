import './styles/app.css';
import audioUrl from './assets/sanshin.mp3?url';
import { SanshinAudio } from './audio/engine.ts';
import { setupPwa } from './pwa.ts';
import { mountController } from './ui/controller.ts';
import { setupHelp } from './ui/help.ts';
import { loadTuning, saveTuning } from './ui/storage.ts';

const root = document.querySelector<HTMLElement>('[data-app]');
const toastRegion = document.querySelector<HTMLElement>('[data-toasts]');

if (root && toastRegion) {
  const audio = new SanshinAudio({ url: audioUrl });
  mountController(root, audio, {
    initialTuning: loadTuning(),
    onTuningChange: (tuning) => saveTuning(tuning),
  });
  setupHelp(document);
  audio.load().catch((error: unknown) => console.error(error));
  setupPwa(toastRegion);
  root.dataset.ready = 'true';
}

import { loadEchoes } from '../model/seed';
import { sizerDesk, type SizerAsk } from './sortieSizer';

// Sizes a Sortie party up off the page's thread, so the page stays smooth while the trial fights and runs play.
const desk = sizerDesk((m) => (self as unknown as Worker).postMessage(m), loadEchoes);
self.onmessage = (e: MessageEvent<SizerAsk>) => void desk(e.data);

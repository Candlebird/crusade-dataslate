import { loadStarter } from './model/seed';

// The site loads these before the pages that need them; the tests always have them.
await loadStarter();

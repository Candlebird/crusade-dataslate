/** Firebase web config. Not secret: the Firestore security rules (firestore.rules) are what protect the data. */
export const firebaseConfig = {
  apiKey: 'AIzaSyBHBFpcIP-S9m7hp6nEa07Y7aTlaE01cRA',
  authDomain: 'crusade-dataslate.firebaseapp.com',
  projectId: 'crusade-dataslate',
  storageBucket: 'crusade-dataslate.firebasestorage.app',
  messagingSenderId: '765607704790',
  appId: '1:765607704790:web:cc6bc5539e268daacdb177',
};

/**
 * The GM, by the SHA-256 (hex) of their lower-case address. Keep in step with firestore.rules (config.test.ts checks).
 * This only keeps the address off the page: an address someone guesses can still be checked against it.
 * Other players are let in by the GM from the Settings page.
 */
export const GM_HASH = '2ed9e2205b92823fb8142f3c56fc08366373d44767952cae0ce65d63d2050190';

export async function emailHash(email: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.toLowerCase()));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const isGmEmail = async (email: string): Promise<boolean> => (await emailHash(email)) === GM_HASH;

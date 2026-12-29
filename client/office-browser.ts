const slot = 'office-device-v1';
function encode(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}
async function load(create: boolean) {
  if (!create && localStorage.getItem(slot) !== '1') return;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(slot, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('device');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? Error('Device unavailable'));
    request.onblocked = () => reject(Error('Device store unavailable'));
  });
  try {
    const pair = await new Promise<CryptoKeyPair | undefined>(
      (resolve, reject) => {
        const request = db
          .transaction('device')
          .objectStore('device')
          .get('pair');
        request.onsuccess = () =>
          resolve(request.result as CryptoKeyPair | undefined);
        request.onerror = () =>
          reject(request.error ?? Error('Device unavailable'));
      },
    );
    if (pair) return pair;
    if (!create) return;
    const fresh = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify'],
    );
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('device', 'readwrite');
      tx.objectStore('device').add(fresh, 'pair');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? Error('Device write failed'));
    });
    return fresh;
  } finally {
    db.close();
  }
}
export async function officeBrowser(create = false) {
  const pair = await load(create);
  if (!pair || pair.privateKey.extractable) return;
  const pub = await crypto.subtle.exportKey('spki', pair.publicKey);
  const fingerprint = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', pub)),
    (x) => x.toString(16).padStart(2, '0'),
  ).join('');
  if (create) localStorage.setItem(slot, '1');
  return {
    fingerprint,
    async prove(url: string, id: string) {
      const proof = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        pair.privateKey,
        new TextEncoder().encode(
          JSON.stringify(['office-browser-v1', location.origin, id]),
        ),
      );
      return fetch(url, {
        method: 'POST',
        mode: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          'X-Office-Device-Key': encode(pub),
          'X-Office-Proof': encode(proof),
          'X-Office-Challenge': id,
        },
      });
    },
  };
}

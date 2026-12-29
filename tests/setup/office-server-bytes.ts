// These mixed DOM/server fixtures load the real bundler through the standalone
// server. jsdom supplies its own typed array realm, while Node's TextEncoder
// and Buffer produce native bytes. Use that realm in these isolated files.
const encoded = new TextEncoder().encode('');
if (!(encoded instanceof Uint8Array)) {
  Object.defineProperty(globalThis, 'Uint8Array', {
    configurable: true,
    writable: true,
    value: Object.getPrototypeOf(encoded).constructor,
  });
}
export {};

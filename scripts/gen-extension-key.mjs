// Prints a manifest "key" and the Chrome extension ID it produces. The ID stays the same on every build,
// which Google needs in order to accept the extension's sign-in. Run once; keep the output.
import { createHash, generateKeyPairSync } from 'node:crypto';

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = publicKey.export({ type: 'spki', format: 'der' });
const id = [...createHash('sha256').update(der).digest().subarray(0, 16)]
  .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15)))
  .join('');
console.log(JSON.stringify({ key: der.toString('base64'), extensionId: id }, null, 2));

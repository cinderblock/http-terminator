import {
  readFileSync,
} from 'fs';
import {
  join,
} from 'path';

// Test-only PKI in test/fixtures: a CA (private key discarded) and a server
// certificate for 127.0.0.1/localhost signed by it, both valid until 2126.
// Clients trust the CA explicitly, so TLS verification stays enabled.
const fixture = (name: string): string => {
  return readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8');
};

export const testCertificateAuthority = fixture('ca.crt');

export const testServerTls = {
  cert: fixture('server.crt'),
  key: fixture('server.key'),
};

import {
  Agent as HttpAgent,
} from 'http';
import {
  Agent as HttpsAgent,
} from 'https';
import safeGot from 'got';
import {
  testCertificateAuthority,
} from './tls';

// Node.js 19+ enables keep-alive on the global agents. Tests that do not pass
// their own agent expect a fresh, non-reused socket per request, so default to
// explicit non-keep-alive agents instead of the globals.
export const got = safeGot.extend({
  agent: {
    http: new HttpAgent({
      keepAlive: false,
    }),
    https: new HttpsAgent({
      keepAlive: false,
    }),
  },
  https: {
    certificateAuthority: testCertificateAuthority,
  },
});

// Fire a request whose socket the test expects the terminator to destroy.
// Node.js 15+ crashes on unhandled rejections, so the expected failure is
// swallowed here.
export const gotAndForget = (url: string): void => {
  got(url).catch(() => {});
};

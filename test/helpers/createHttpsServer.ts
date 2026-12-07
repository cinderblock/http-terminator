import {
  createServer,
} from 'https';
import {
  promisify,
} from 'util';
import {
  testServerTls,
} from './tls';
import type {
  TestServerFactory,
} from './types';

export const createHttpsServer: TestServerFactory = async (requestHandler) => {
  const httpsOptions = testServerTls;

  const server = createServer(
    httpsOptions,
    (incomingMessage, serverResponse) => {
      requestHandler(serverResponse);
    },
  );

  let serverShutingDown;

  const stop = () => {
    if (serverShutingDown) {
      return serverShutingDown;
    }

    serverShutingDown = promisify(server.close.bind(server))();

    return serverShutingDown;
  };

  const getConnections = () => {
    return promisify(server.getConnections.bind(server))();
  };

  return await new Promise((resolve, reject) => {
    server.once('error', reject);

    server.listen(0, '127.0.0.1', () => {
      // @ts-expect-error-error address should be always available inside the `.listen()` block.
      const port = server.address().port;
      const url = 'https://127.0.0.1:' + port;

      resolve({
        getConnections,
        port,
        server,
        stop,
        url,
      });
    });
  });
};

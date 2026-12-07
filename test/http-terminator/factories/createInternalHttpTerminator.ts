import KeepAliveHttpAgent from 'agentkeepalive';
import test from 'ava';
import waitFor from 'p-wait-for';
import sinon from 'sinon';
import {
  createInternalHttpTerminator,
} from '../../../src/factories/createInternalHttpTerminator';
import {
  createHttpServer,
} from '../../helpers/createHttpServer';
import {
  createHttpsServer,
} from '../../helpers/createHttpsServer';
import {
  got,
  gotAndForget,
} from '../../helpers/got';

// Node.js timers may fire up to ~1 ms early relative to Date.now().
const TIMER_SLACK = 5;

// Poll for a condition instead of sleeping a fixed time, so a loaded machine
// slows the tests down rather than failing them.
const waitUntil = (condition: () => boolean): Promise<void> => {
  return waitFor(condition, {
    interval: 5,
  });
};

test('terminates HTTP server with no connections', async (t) => {
  t.timeout(2_000);

  // eslint-disable-next-line @typescript-eslint/no-empty-function
  const httpServer = await createHttpServer(() => {});

  t.true(httpServer.server.listening);

  const terminator = createInternalHttpTerminator({
    server: httpServer.server,
  });

  await terminator.terminate();

  t.false(httpServer.server.listening);
});

test('terminates hanging sockets after httpResponseTimeout', async (t) => {
  t.timeout(2_000);

  const spy = sinon.spy();

  const httpServer = await createHttpServer(() => {
    spy();
  });

  const terminator = createInternalHttpTerminator({
    gracefulTerminationTimeout: 150,
    server: httpServer.server,
  });

  gotAndForget(httpServer.url);

  await waitUntil(() => {
    return spy.called;
  });

  const started = Date.now();
  const terminating = terminator.terminate();

  // The hanging socket survives until gracefulTerminationTimeout.
  t.is(await httpServer.getConnections(), 1);

  await terminating;

  t.true(Date.now() - started >= 150 - TIMER_SLACK);
  t.is(await httpServer.getConnections(), 0);
});

test('server stops accepting new connections after terminator.terminate() is called', async (t) => {
  t.timeout(2_000);

  const spy = sinon.spy((serverResponse) => {
    setTimeout(() => {
      serverResponse.end('foo');
    }, 100);
  });

  const httpServer = await createHttpServer(spy);

  const terminator = createInternalHttpTerminator({
    gracefulTerminationTimeout: 150,
    server: httpServer.server,
  });

  const request0 = got(httpServer.url);

  await waitUntil(() => {
    return spy.called;
  });

  void terminator.terminate();

  const request1 = got(httpServer.url, {
    retry: 0,
    timeout: {
      connect: 50,
    },
  });

  await t.throwsAsync(request1);

  const response0 = await request0;

  t.is(response0.headers.connection, 'close');
  t.is(response0.body, 'foo');
});

test('ongoing requests receive {connection: close} header', async (t) => {
  t.timeout(2_000);

  const spy = sinon.spy((serverResponse) => {
    setTimeout(() => {
      serverResponse.end('foo');
    }, 100);
  });

  const httpServer = await createHttpServer(spy);

  const terminator = createInternalHttpTerminator({
    gracefulTerminationTimeout: 150,
    server: httpServer.server,
  });

  const request = got(httpServer.url, {
    agent: {
      http: new KeepAliveHttpAgent(),
    },
  });

  await waitUntil(() => {
    return spy.called;
  });

  void terminator.terminate();

  const response = await request;

  t.is(response.headers.connection, 'close');
  t.is(response.body, 'foo');
});

test('ongoing requests receive {connection: close} header (new request reusing an existing socket)', async (t) => {
  t.timeout(5_000);

  const stub = sinon.stub();

  stub
    .onCall(0)
    .callsFake((serverResponse) => {
      serverResponse.write('foo');

      setTimeout(() => {
        serverResponse.end('bar');
      }, 50);
    });

  stub
    .onCall(1)
    .callsFake((serverResponse) => {
      // @todo Unable to intercept the response without the delay.
      // When `end()` is called immediately, the `request` event
      // already has `headersSent=true`. It is unclear how to intercept
      // the response beforehand.
      setTimeout(() => {
        serverResponse.end('baz');
      }, 50);
    });

  const httpServer = await createHttpServer(stub);

  const terminator = createInternalHttpTerminator({
    gracefulTerminationTimeout: 1_000,
    server: httpServer.server,
  });

  const agent = new KeepAliveHttpAgent({
    maxSockets: 1,
  });

  const request0 = got(httpServer.url, {
    agent: {
      http: agent,
    },
  });

  await waitUntil(() => {
    return stub.callCount === 1;
  });

  void terminator.terminate();

  const request1 = got(httpServer.url, {
    agent: {
      http: agent,
    },
    retry: 0,
  });

  await waitUntil(() => {
    return stub.callCount === 2;
  });

  const response0 = await request0;

  t.is(response0.headers.connection, 'keep-alive');
  t.is(response0.body, 'foobar');

  const response1 = await request1;

  t.is(response1.headers.connection, 'close');
  t.is(response1.body, 'baz');
});

test('empties internal socket collection', async (t) => {
  t.timeout(2_000);

  const httpServer = await createHttpServer((serverResponse) => {
    serverResponse.end('foo');
  });

  const terminator = createInternalHttpTerminator({
    gracefulTerminationTimeout: 150,
    server: httpServer.server,
  });

  await got(httpServer.url);

  await waitUntil(() => {
    return terminator.sockets.size === 0;
  });

  t.is(terminator.sockets.size, 0);
  t.is(terminator.secureSockets.size, 0);

  await terminator.terminate();
});

test('empties internal socket collection for https server', async (t) => {
  t.timeout(2_000);

  const httpsServer = await createHttpsServer((serverResponse) => {
    serverResponse.end('foo');
  });

  const terminator = createInternalHttpTerminator({
    gracefulTerminationTimeout: 150,
    server: httpsServer.server,
  });

  await got(httpsServer.url);

  await waitUntil(() => {
    return terminator.secureSockets.size === 0;
  });

  t.is(terminator.secureSockets.size, 0);

  await terminator.terminate();
});

test('closes immediately after in-flight connections are closed (#16)', async (t) => {
  t.timeout(5_000);

  const spy = sinon.spy((serverResponse) => {
    setTimeout(() => {
      serverResponse.end('foo');
    }, 100);
  });

  const httpServer = await createHttpServer(spy);

  t.true(httpServer.server.listening);

  const terminator = createInternalHttpTerminator({
    gracefulTerminationTimeout: 5_000,
    server: httpServer.server,
  });

  gotAndForget(httpServer.url);

  await waitUntil(() => {
    return spy.called;
  });

  t.is(await httpServer.getConnections(), 1);

  const started = Date.now();

  // Resolves once serverResponse.end drains the in-flight connection, far
  // sooner than the graceful termination timeout.
  await terminator.terminate();

  t.true(Date.now() - started < 2_500);
  t.is(await httpServer.getConnections(), 0);
});

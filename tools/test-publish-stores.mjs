import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { publishStores } from './publish-stores.mjs';

const originalDirectory = process.cwd();
const version = '1.1.2';
const itemId = 'a'.repeat(32);
const guid = 'free-chess-review@gabe-vand';
const resource = `/v2/publishers/publisher/items/${itemId}`;
const addon = `/api/v5/addons/addon/${encodeURIComponent(guid)}/`;
const uploads = '/api/v5/addons/upload/';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const env = {
  CWS_EXTENSION_ID: itemId,
  CWS_PUBLISHER_ID: 'publisher',
  CWS_SERVICE_ACCOUNT_JSON: JSON.stringify({
    type: 'service_account',
    client_email: 'publisher@example.invalid',
    private_key: privateKey.export({ format: 'pem', type: 'pkcs8' }),
  }),
  AMO_API_KEY: 'test-issuer',
  AMO_API_SECRET: 'test-secret',
};

let directory;
before(() => {
  directory = mkdtempSync(join(tmpdir(), 'extension-release-test-'));
  process.chdir(directory);
  mkdirSync('dist');
  for (const prefix of ['free-chess-review', 'free-chess-review-firefox', 'source']) {
    writeFileSync(`dist/${prefix}-${version}.zip`, prefix);
  }
});
after(() => {
  process.chdir(originalDirectory);
  for (const prefix of ['free-chess-review', 'free-chess-review-firefox', 'source']) {
    rmSync(join(directory, `dist/${prefix}-${version}.zip`));
  }
  rmdirSync(join(directory, 'dist'));
  rmdirSync(directory);
});

function mockStores(t, { chromeAccepted = false, firefoxInvalid = false, firefoxDenied = false, firefoxPending = false } = {}) {
  const events = [];
  const current = { version: '1.1.1', file: { status: firefoxPending ? 'unreviewed' : 'public' } };
  t.mock.method(globalThis, 'fetch', async (url, { body, headers, method = 'GET' }) => {
    const path = new URL(url).pathname;
    events.push(`${method} ${path}`);
    if (path === '/token') {
      assert.equal(body.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      return Response.json({ access_token: 'test-token' });
    }
    if (path.startsWith('/api/v5/')) assert.match(headers.Authorization, /^JWT [\w.-]+$/);
    else assert.equal(headers.Authorization, 'Bearer test-token');
    switch (`${method} ${path}`) {
      case `GET ${resource}:fetchStatus`:
        return Response.json({
          itemId,
          submittedItemRevisionStatus: chromeAccepted ? {
            state: 'PENDING_REVIEW', distributionChannels: [{ crxVersion: version }],
          } : undefined,
        });
      case `GET ${addon}`:
        return Response.json({ guid, id: 123, current_version: current });
      case `GET ${addon}versions/`:
        if (firefoxDenied) return Response.json({ detail: 'Permission denied' }, { status: 403 });
        return Response.json({ results: [current] });
      case `POST /upload${resource}:upload`:
        assert.equal(await body.text(), 'free-chess-review');
        return Response.json({ uploadState: 'SUCCEEDED', crxVersion: version });
      case `POST ${uploads}`:
        assert.equal(body.get('channel'), 'listed');
        assert.equal(await body.get('upload').text(), 'free-chess-review-firefox');
        return Response.json({ uuid: 'test-upload' });
      case `GET ${uploads}test-upload/`:
        assert.equal(new URL(url).searchParams.get('addon'), '123');
        return Response.json({ processed: true, valid: !firefoxInvalid });
      case `POST ${resource}:publish`:
        assert.equal(JSON.parse(body).publishType, 'DEFAULT_PUBLISH');
        return Response.json({ state: 'PENDING_REVIEW' });
      case `POST ${addon}versions/`:
        assert.equal(body.get('upload'), 'test-upload');
        assert.equal(await body.get('source').text(), 'source');
        return Response.json({ version, file: { status: 'unreviewed' } });
      default:
        throw new Error(`Unexpected request for ${path}`);
    }
  });
  return events;
}

test('verify authenticates both listings without uploading or submitting', async t => {
  const events = mockStores(t);
  await publishStores('verify', version, env);
  assert.deepEqual(events.filter(event => event.startsWith('POST')), ['POST /token']);
});

test('verify reports a first Firefox release awaiting review even if Chrome is unconfigured', async t => {
  const events = mockStores(t, { firefoxPending: true });
  const log = t.mock.method(console, 'log', () => {});
  await assert.rejects(publishStores('verify', version, { ...env, CWS_SERVICE_ACCOUNT_JSON: '' }), /Configure CWS_SERVICE_ACCOUNT_JSON/);
  assert.ok(events.includes(`GET ${addon}versions/`));
  assert.ok(log.mock.calls.some(call => call.arguments[0] === 'Firefox published none, awaiting review 1.1.1'));
  assert.ok(!events.some(event => event.startsWith('POST')));
});

test('submit waits for Firefox validation and includes the reviewer source', async t => {
  const events = mockStores(t);
  await publishStores('submit', version, env);
  const validation = events.indexOf(`GET ${uploads}test-upload/`);
  assert.ok(validation >= 0 && events.indexOf(`POST ${resource}:publish`) > validation);
  assert.ok(events.indexOf(`POST ${addon}versions/`) > validation);
});

test('a denied listing stops the release before any upload', async t => {
  const events = mockStores(t, { firefoxDenied: true });
  await assert.rejects(publishStores('submit', version, env), /Firefox listed versions failed/);
  assert.deepEqual(events.filter(event => event.startsWith('POST')), ['POST /token']);
});

test('failed Firefox validation prevents both review submissions', async t => {
  const events = mockStores(t, { firefoxInvalid: true });
  await assert.rejects(publishStores('submit', version, env), /Firefox package failed validation/);
  assert.ok(!events.includes(`POST ${resource}:publish`));
  assert.ok(!events.includes(`POST ${addon}versions/`));
});

test('retry skips Chrome when it has already accepted this version', async t => {
  const events = mockStores(t, { chromeAccepted: true });
  await publishStores('submit', version, env);
  assert.ok(!events.includes(`POST /upload${resource}:upload`));
  assert.ok(!events.includes(`POST ${resource}:publish`));
  assert.ok(events.includes(`POST ${addon}versions/`));
});

test('chrome only submits Chrome and never contacts Mozilla, even with Firefox awaiting review', async t => {
  const events = mockStores(t, { firefoxPending: true });
  await publishStores('submit', version, env, 'chrome');
  assert.ok(events.includes(`POST ${resource}:publish`));
  assert.ok(!events.some(event => event.includes(addon)));
});

test('firefox only submits Firefox without Chrome credentials', async t => {
  const events = mockStores(t);
  await publishStores('submit', version, { ...env, CWS_SERVICE_ACCOUNT_JSON: '' }, 'firefox');
  assert.ok(events.includes(`POST ${addon}versions/`));
  assert.ok(!events.includes(`POST ${resource}:publish`));
});

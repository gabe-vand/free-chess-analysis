import { createHmac, randomUUID, sign } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { versionParts } from './release-version.mjs';

const chromeHost = 'https://chromewebstore.googleapis.com';
const oauthHost = 'https://oauth2.googleapis.com/token';
const amoHost = 'https://addons.mozilla.org/api/v5';
const geckoId = 'free-chess-review@gabe-vand';

function requireSetting(env, key) {
  if (!env[key]?.trim()) throw new Error(`Configure ${key} in GitHub Actions`);
  return env[key].trim();
}

function jwt(algorithm, claims, signer) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const message = `${encode({ alg: algorithm, typ: 'JWT' })}.${encode(claims)}`;
  return `${message}.${signer(message).toString('base64url')}`;
}

async function request(label, url, options) {
  let response;
  try {
    response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(120_000) });
  } catch {
    throw new Error(`${label} could not reach the API or timed out`);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = result?.error?.status ?? result?.non_field_errors?.[0] ?? result?.detail;
    throw new Error(`${label} failed (HTTP ${response.status})${typeof detail === 'string' ? `: ${detail}` : ''}`);
  }
  if (!result) throw new Error(`${label} returned an unexpected response`);
  return result;
}

async function waitFor(label, read, pending) {
  for (let attempt = 0; attempt < 36; attempt++) {
    const result = await read();
    if (!pending(result)) return result;
    await pause(5000);
  }
  throw new Error(`${label} still processing after three minutes`);
}

function compareVersions(left, right) {
  // Existing store releases can have fewer or more components than our three-part version.
  const parts = left.split('.').map(Number);
  const other = right.split('.').map(Number);
  for (let i = 0; i < Math.max(parts.length, other.length); i++) {
    const difference = (parts[i] ?? 0) - (other[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function checkVersion(label, requested, existing) {
  if (existing.some(version => !/^\d+(?:\.\d+)*$/.test(version))) {
    throw new Error(`${label} has a version outside the numeric release scheme`);
  }
  if (existing.some(version => compareVersions(version, requested) > 0)) {
    throw new Error(`${label} already has a version newer than ${requested}: ${existing.join(', ')}`);
  }
}

function chromeVersions(revision) {
  return (revision?.distributionChannels ?? []).map(channel => channel.crxVersion).filter(Boolean);
}

async function chromeClient(env) {
  const publisher = requireSetting(env, 'CWS_PUBLISHER_ID');
  const item = requireSetting(env, 'CWS_EXTENSION_ID');
  if (!/^[a-zA-Z0-9_-]+$/.test(publisher) || !/^[a-p]{32}$/.test(item)) {
    throw new Error('Invalid Chrome Web Store publisher or extension ID');
  }
  let credentials;
  const json = requireSetting(env, 'CWS_SERVICE_ACCOUNT_JSON');
  try {
    credentials = JSON.parse(json);
  } catch {
    throw new Error('CWS_SERVICE_ACCOUNT_JSON must contain the service account key JSON');
  }
  if (credentials?.type !== 'service_account' || !credentials.client_email || !credentials.private_key) {
    throw new Error('CWS_SERVICE_ACCOUNT_JSON must contain a Google service account key');
  }
  const now = Math.floor(Date.now() / 1000);
  let assertion;
  try {
    assertion = jwt('RS256', {
      iss: credentials.client_email,
      scope: 'https://www.googleapis.com/auth/chromewebstore',
      aud: oauthHost,
      iat: now,
      exp: now + 3600,
    }, value => sign('RSA-SHA256', Buffer.from(value), credentials.private_key));
  } catch {
    throw new Error('The Chrome service account private key could not sign a token');
  }
  const token = await request('Chrome token exchange', oauthHost, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!token.access_token) throw new Error('Chrome token exchange returned no access token');
  const resource = `publishers/${publisher}/items/${item}`;
  const chrome = (label, route, { headers, ...options } = {}) => request(`Chrome ${label}`, `${chromeHost}${route}`, {
    ...options,
    headers: { ...headers, Authorization: `Bearer ${token.access_token}` },
  });
  const status = () => chrome('item status', `/v2/${resource}:fetchStatus`);

  return {
    async inspect(version, submitting) {
      const response = await status();
      if (response.itemId !== item) throw new Error('Chrome returned a different extension ID');
      const published = chromeVersions(response.publishedItemRevisionStatus);
      const submission = response.submittedItemRevisionStatus;
      const submitted = chromeVersions(submission);
      const inReview = ['PENDING_REVIEW', 'STAGED'].includes(submission?.state);
      console.log(`Chrome published ${published.join(', ') || 'none'}, submitted ${submitted.join(', ') || 'none'} (${submission?.state || 'idle'})`);
      if (!submitting) return;
      if (response.takenDown) throw new Error('Chrome has taken down this item');
      checkVersion('Chrome', version, [...published, ...submitted]);
      if (published.includes(version) || (inReview && submitted.includes(version))) return true;
      if (inReview) throw new Error('Chrome has another submission under review or staged');
      if (submitted.includes(version)) throw new Error(`Chrome already recorded ${version} in state ${submission.state}; check its dashboard`);
    },
    async stage(version) {
      const upload = await chrome('package upload', `/upload/v2/${resource}:upload?uploadType=media`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: await openAsBlob(`dist/free-chess-review-${version}.zip`, { type: 'application/zip' }),
      });
      if (upload.crxVersion && upload.crxVersion !== version) throw new Error('Chrome uploaded an unexpected version');
      // The reference uses IN_PROGRESS, but the upload method also documents UPLOAD_IN_PROGRESS.
      const pending = state => ['IN_PROGRESS', 'UPLOAD_IN_PROGRESS'].includes(state);
      let state = upload.uploadState;
      if (pending(state)) {
        const result = await waitFor('Chrome package upload', status, item => pending(item.lastAsyncUploadState));
        state = result.lastAsyncUploadState;
      }
      if (state !== 'SUCCEEDED') throw new Error(`Chrome package upload returned ${state ?? 'no upload state'}`);
    },
    async submit() {
      const result = await chrome('submission', `/v2/${resource}:publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
      });
      console.log(`Chrome accepted the submission (${result.state ?? 'see Chrome Web Store dashboard'})`);
    },
  };
}

function firefoxClient(env) {
  const key = requireSetting(env, 'AMO_API_KEY');
  const secret = requireSetting(env, 'AMO_API_SECRET');
  const amo = (label, route, options) => {
    const iat = Math.floor(Date.now() / 1000);
    const token = jwt('HS256', { iss: key, iat, exp: iat + 60, jti: randomUUID() },
      value => createHmac('sha256', secret).update(value).digest());
    return request(`Firefox ${label}`, `${amoHost}${route}`, {
      ...options,
      headers: { Authorization: `JWT ${token}` },
    });
  };
  const addon = `/addons/addon/${encodeURIComponent(geckoId)}/`;
  let addonId;

  return {
    async inspect(version, submitting) {
      const listing = await amo('listing', addon);
      if (listing.guid !== geckoId || !Number.isSafeInteger(listing.id)) {
        throw new Error('Firefox returned a different add-on');
      }
      addonId = listing.id;
      const { results } = await amo('listed versions', `${addon}versions/?filter=all_without_unlisted&page_size=50`);
      if (!Array.isArray(results)) throw new Error('Firefox did not return a version list');
      // Before first approval, AMO can return the in-review version as current_version.
      const current = listing.current_version;
      const published = current?.file?.status === 'public'
        ? current.version
        : results.find(entry => entry.file?.status === 'public')?.version;
      const pending = results.filter(entry => entry.file?.status === 'unreviewed');
      console.log(`Firefox published ${published ?? 'none'}, awaiting review ${pending.map(entry => entry.version).join(', ') || 'none'}`);
      if (!submitting) return;
      if (['deleted', 'disabled', 'rejected'].includes(listing.status)) {
        throw new Error(`Firefox listing status is ${listing.status}`);
      }
      checkVersion('Firefox', version, [current?.version, ...results.map(entry => entry.version)].filter(Boolean));
      const existing = results.find(entry => entry.version === version);
      if (published === version || ['public', 'unreviewed'].includes(existing?.file?.status)) return true;
      if (existing) throw new Error(`Firefox already recorded ${version}; check its dashboard`);
      if (pending.length) throw new Error('Firefox has another listed version awaiting review');
    },
    async stage(version) {
      const form = new FormData();
      const packageName = `free-chess-review-firefox-${version}.zip`;
      form.set('upload', await openAsBlob(`dist/${packageName}`, { type: 'application/zip' }), packageName);
      form.set('channel', 'listed');
      const upload = await amo('package upload', '/addons/upload/', { method: 'POST', body: form });
      if (!/^[a-z0-9-]+$/i.test(upload.uuid ?? '')) throw new Error('Firefox upload returned no UUID');
      const result = await waitFor('Firefox validation',
        () => amo('validation', `/addons/upload/${upload.uuid}/?full_check=true&addon=${addonId}`),
        details => !details.processed);
      if (!result.valid) {
        const errors = (result.validation?.messages ?? [])
          .filter(message => message.type === 'error')
          .map(message => message.message)
          .join('; ');
        throw new Error(`Firefox package failed validation${errors ? `: ${errors}` : ''}`);
      }
      return upload.uuid;
    },
    async submit(version, uuid) {
      const sourceName = `source-${version}.zip`;
      const form = new FormData();
      form.set('upload', uuid);
      form.set('source', await openAsBlob(`dist/${sourceName}`, { type: 'application/zip' }), sourceName);
      const response = await amo('submission', `${addon}versions/`, { method: 'POST', body: form });
      if (response.version !== version) throw new Error('Firefox did not confirm the requested submission version');
      console.log(`Firefox accepted the submission (${response.file?.status ?? 'see Firefox Add-on Developer Hub'})`);
    },
  };
}

async function both(operations) {
  const results = await Promise.allSettled(operations);
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason.message);
  if (errors.length) throw new Error(errors.join('\n'));
  return results.map(result => result.value);
}

const STORES = { both: ['Chrome', 'Firefox'], chrome: ['Chrome'], firefox: ['Firefox'] };

/** stores: 'both' (default), 'chrome' or 'firefox'. A store left out is not contacted at all. */
export async function publishStores(mode, version, env = process.env, stores = 'both') {
  if (!['verify', 'submit'].includes(mode)) throw new Error('Expected verify or submit');
  if (!STORES[stores]) throw new Error('Expected stores both, chrome or firefox');
  versionParts(version);
  const submitting = mode === 'submit';
  const names = STORES[stores];
  const clients = names.map(name => Promise.resolve().then(() => (name === 'Chrome' ? chromeClient(env) : firefoxClient(env))));
  const selected = await both(clients.map(async client => {
    const store = await client;
    return { store, accepted: await store.inspect(version, submitting) };
  }));
  if (!submitting) return;

  // Validate every uploaded package before asking any store to start review.
  const uploads = await both(selected.map(({ store, accepted }) => accepted ? undefined : store.stage(version)));
  await both(selected.map(({ store, accepted }, index) => {
    if (accepted) {
      console.log(`${names[index]} already accepted ${version}`);
      return;
    }
    return store.submit(version, uploads[index]);
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await publishStores(process.argv[2], process.argv[3], process.env, process.argv[4] || 'both');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

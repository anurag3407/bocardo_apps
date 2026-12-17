#!/usr/bin/env node
// Offline integration probes. Load only the TypeScript under test, never the real
// telemetry SDKs, session, device storage, .env, or the app's networking stack.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const clients = ['customer-app', 'restaurant-app', 'rider-app', 'admin-panel'];
const targets = process.argv.slice(2);
const read = (path) => readFileSync(path, 'utf8');
const policy = (path) => read(path).replace(/from '@sentry\/[^']+'/, "from 'sdk'");
const canonical = policy(join(root, 'api/src/safe-event.ts'));

for (const app of targets.length ? targets : clients) {
  assert.ok(clients.includes(app), 'Unknown client');
  const project = join(root, app);
  const dir = join(project, 'src/core/telemetry');
  const local = createRequire(join(project, 'package.json'));
  const ts = local('typescript');
  assert.equal(policy(join(dir, 'safe-event.ts')), canonical, app + ': policy drift');

  function load(file, deps = {}) {
    const source = ts.transpileModule(read(join(dir, file + '.ts')), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const exports = {};
    runInNewContext(source, {
      exports, __DEV__: false, window: {}, navigator: { doNotTrack: '0' },
      require(id) {
        assert.ok(Object.hasOwn(deps, id), 'Unexpected import: ' + id);
        return deps[id];
      },
    }, { filename: file + '.ts', timeout: 2000 });
    return exports;
  }

  const id = '1f532965-2401-4928-bc05-1aff518e3364';
  for (const mode of ['off', 'errors', 'both']) {
    const env = {
      app: app.replace('-app', ''), sentryDsn: mode === 'off' ? '' : 'fixture',
      posthogKey: mode === 'both' ? 'fixture' : '', posthogHost: 'https://example.test',
    };
    let user = null;
    let route;
    let errors = 0;
    let starts = 0;
    let captures = 0;
    let options;
    const sentry = {
      init: () => { errors += 1; },
      expoRouterIntegration: () => ({}),
      setUser: (value) => { user = value; },
      setTag: (key, value) => { if (key === 'route') route = value; },
      captureException: () => { throw Error('Optional SDK unavailable'); },
    };
    if (app === 'admin-panel') {
      let optedIn = false;
      const client = load('telemetry', {
        '@sentry/nextjs': sentry,
        '@/core/config/env': { env },
        '@/core/auth/claims': { isAdmin: () => true },
        './consent': { getConsent: () => ({ analytics: optedIn }) },
        './console-properties': load('console-properties'),
        'posthog-js': {
          init: (_key, value) => { starts += 1; options = value; },
          reset() {}, identify() {}, opt_in_capturing() {}, opt_out_capturing() {},
        },
      });
      client.startAnalytics();
      assert.equal(starts, 0);
      optedIn = true;
      client.identifyAdmin({ sub: id });
      assert.equal(starts, mode === 'both' ? 1 : 0);
      assert.equal(user?.id, mode === 'off' ? undefined : id);
      if (options) {
        assert.equal(options.autocapture, false);
        const event = options.before_send({ event: '$pageview', properties: {
          $pathname: '/orders/private?x', $current_url: 'private', $referrer: 'private',
          $elements: ['private'], $set: { name: 'private' }, $session_id: id,
        }, $set_once: { url: 'private' } });
        assert.equal(event.properties.$pathname, '/orders/[id]');
        assert.equal(event.properties.$session_id, id);
        assert.ok(!JSON.stringify(event).includes('private'));
      }
      optedIn = false;
      client.stopAnalytics();
      assert.equal(user, null);
      if (options) assert.equal(options.before_send({ event: '$pageview', properties: {} }), null);
    } else {
      const state = load('consent-store', {
        'expo-crypto': { randomUUID },
        'expo-sqlite/kv-store': { getItemSync: () => null, setItemSync() {}, removeItemSync() {} },
        zustand: local('zustand'), 'zustand/middleware': local('zustand/middleware'),
      });
      const consent = state.useConsent.getState;
      let cleared = false;
      class Analytics {
        constructor(_key, value) { starts += 1; options = value; }
        setPersistedProperty(key, value) { cleared = key === 'queue' && value.length === 0; }
        capture() { captures += 1; throw Error('Offline'); }
        reset() {}
        identify() {}
        optOut() {}
        optIn() {}
      }
      const client = load('telemetry', {
        '@sentry/react-native': sentry, 'expo-constants': {},
        'posthog-react-native': { __esModule: true, default: Analytics, PostHogPersistedProperty: { Queue: 'queue' } },
        '@/core/config/env': { env }, './consent-store': state,
        './safe-event': load('safe-event'), './usage': load('usage'),
      });
      client.initTelemetry();
      client.initTelemetry();
      client.identifyUser(id);
      client.trackScreen('/order/[id]');
      assert.equal(route, mode === 'off' ? undefined : '/order/[id]');
      assert.equal(errors, mode === 'off' ? 0 : 1);
      assert.equal(starts, 0);
      consent().decide(true);
      const previous = consent().decision;
      assert.equal(starts, mode === 'both' ? 1 : 0);
      assert.equal(user?.id, mode === 'off' ? undefined : id);
      client.track('checkout_started');
      client.reportError(Error('fixture'));
      assert.equal(captures, mode === 'both' ? 1 : 0);
      consent().decide(false);
      consent().markSynced(previous);
      assert.equal(consent().pendingSync, true, 'An older response must not acknowledge a new decision');
      assert.equal(user, null);
      if (options) {
        assert.ok(cleared);
        assert.equal(options.before_send({ event: '$screen' }), null);
      }
      client.track('checkout_completed');
      assert.equal(captures, mode === 'both' ? 1 : 0);
      consent().decide(true);
      client.identifyUser(randomUUID());
      assert.equal(state.analyticsAllowed(), false, 'An account cannot inherit a different account’s consent');
      assert.equal(user, null);
    }
  }
  console.log(app + ': telemetry checks passed (disabled, errors only, opt-in, withdrawal).');
}

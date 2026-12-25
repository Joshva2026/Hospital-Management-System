'use strict';

// Standalone frontend regression checks; no backend, database, credentials or
// patient records. Every API response is a synthetic, in-memory aggregate.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const frontend = path.resolve(__dirname, '..');
const controllerSource = fs.readFileSync(path.join(frontend, 'js/controllers/dashboard.controller.js'), 'utf8');
const template = fs.readFileSync(path.join(frontend, 'partials/dashboard.html'), 'utf8');
const translations = fs.readFileSync(path.join(frontend, 'js/i18n.js'), 'utf8');

function fixture(occupied, available, wards = []) {
  let summary = { occupied_beds: occupied, available_beds: available };
  const charts = new Map();
  const calls = [];
  let createController;
  const scope = { $on() {} };
  function Chart(canvas, config) {
    this.config = config;
    charts.set(canvas.id, this);
    this.destroy = () => { if (charts.get(canvas.id) === this) charts.delete(canvas.id); };
  }
  const get = (url) => {
    calls.push(url);
    const responses = {
      '/dashboard/summary': summary,
      '/dashboard/charts/daily-trend': [],
      '/dashboard/charts/admissions-vs-discharges': [],
      '/dashboard/charts/patient-type-distribution': [],
      '/dashboard/charts/speciality-distribution': [],
      '/dashboard/charts/bed-occupancy': wards,
      '/audit-logs': [],
    };
    assert.ok(Object.hasOwn(responses, url), 'Only expected fixture GETs are permitted');
    return Promise.resolve({ data: responses[url] });
  };
  vm.runInNewContext(controllerSource, {
    angular: { module: () => ({ controller: (_, registered) => { createController = registered.at(-1); } }) },
    document: { getElementById: (id) => ({ id }) },
    Chart,
  });
  createController(scope, (callback) => callback(), { all: (promises) => Promise.all(promises) },
    { get }, { error: (msg) => assert.fail(msg) });
  return { scope, charts, calls, setSummary: (value) => { summary = value; } };
}

const drain = () => new Promise((resolve) => setImmediate(resolve));
function expectCapacity(scope, occupied, available, usable, rate) {
  const b = scope.bedCapacity;
  assert.equal(b.occupied, occupied);
  assert.equal(b.available, available);
  assert.equal(b.usable, usable);
  assert.equal(b.hasRate, rate !== null);
  if (rate === null) assert.equal(b.rate, null);
  else assert.ok(Math.abs(b.rate - rate) < 1e-9);
}

for (const [name, occupied, available] of [['strings', '19', '80'], ['numbers', 19, 80], ['mixed', '19', 80]]) {
  test(`summary ${name}: 99 usable, 19% displayed, chart uses identical counts`, async () => {
    const f = fixture(occupied, available, [{ ward_name: 'Synthetic ward', occupied, available, maintenance: '6' }]);
    await drain();
    expectCapacity(f.scope, 19, 80, 99, 19 / 99 * 100);
    assert.equal(Math.round(f.scope.bedCapacity.rate), 19);
    assert.deepEqual(Array.from(f.charts.get('chartBedDonut').config.data.datasets[0].data), [19, 80]);
    const ward = f.scope.wardStats[0];
    assert.equal(ward.usable, 99);
    assert.equal(ward.maintenance, 6);
    assert.equal(ward.rate, f.scope.bedCapacity.rate);
    assert.deepEqual(Array.from(f.charts.get('chartBedOcc').config.data.datasets, x => Array.from(x.data)), [[19], [80], [6]]);
  });
}

for (const [name, occupied, available, expected] of [
  ['all zero strings', '0', '0', [0, 0, 0, null]],
  ['all zero numbers', 0, 0, [0, 0, 0, null]],
  ['all available', '0', '80', [0, 80, 80, 0]],
  ['all occupied', '19', '0', [19, 0, 19, 100]],
  ['occupied missing', undefined, '80', [null, 80, null, null]],
  ['available null', '19', null, [19, null, null, null]],
  ['both missing', undefined, undefined, [null, null, null, null]],
  ['blank / malformed', '', 'not a number', [null, null, null, null]],
  ['negative / nonfinite', -1, Infinity, [null, null, null, null]],
  ['fraction / boolean', 1.5, false, [null, null, null, null]],
]) {
  test(`${name}: no NaN, fake denominator or misleading donut`, async () => {
    const f = fixture(occupied, available);
    await drain();
    expectCapacity(f.scope, ...expected);
    assert.equal(f.charts.has('chartBedDonut'), expected[3] !== null);
  });
}

test('maintenance-only ward is not usable capacity or 0% occupancy', async () => {
  const f = fixture(0, 0, [{ ward_name: 'Synthetic closed ward', occupied: '0', available: '0', maintenance: '6' }]);
  await drain();
  const w = f.scope.wardStats[0];
  assert.equal(w.usable, 0);
  assert.equal(w.rate, null);
  assert.equal(w.hasRate, false);
  assert.equal(w.maintenance, 6);
  assert.equal(f.scope.emptyCharts.bedOcc, false);
  assert.equal(f.charts.has('chartBedDonut'), false);
  assert.deepEqual(Array.from(f.charts.get('chartBedOcc').config.data.datasets, x => Array.from(x.data)), [[0], [0], [6]]);
});

test('Today summary refresh rebuilds donut, handles both missing and zero, then date range restores it', async () => {
  const f = fixture('19', '80');
  await drain();
  f.setSummary({ occupied_beds: 3, available_beds: '7' });
  f.scope.setRange('Today');
  await drain();
  expectCapacity(f.scope, 3, 7, 10, 30);
  assert.deepEqual(Array.from(f.charts.get('chartBedDonut').config.data.datasets[0].data), [3, 7]);
  f.setSummary({});
  f.scope.setRange('Today');
  await drain();
  expectCapacity(f.scope, null, null, null, null);
  assert.equal(f.charts.has('chartBedDonut'), false);
  f.setSummary({ occupied_beds: '0', available_beds: '0' });
  f.scope.setRange('Today');
  await drain();
  expectCapacity(f.scope, 0, 0, 0, null);
  f.setSummary({ occupied_beds: '19', available_beds: 80 });
  f.scope.setRange(14);
  await drain();
  expectCapacity(f.scope, 19, 80, 99, 19 / 99 * 100);
  assert.deepEqual(Array.from(f.charts.get('chartBedDonut').config.data.datasets[0].data), [19, 80]);
});

test('dashboard template binds shared numeric state and explains the denominator in both languages', () => {
  assert.doesNotMatch(template, /summary\.(occupied_beds|available_beds)/);
  assert.match(template, /bedCapacity\.rate \| number:0/);
  assert.match(template, /bedCapacity\.usable/);
  assert.match(template, /bedCapacity\.hasRate/);
  assert.match(template, /w\.usable/);
  for (const key of ['usableBeds','usableOccupancy','usableBedsOccupied','usableBedsDefinition','maintenance','noUsableBeds','bedCountsUnavailable']) {
    assert.equal((translations.match(new RegExp("'dash\\." + key + "':", 'g')) || []).length, 2, key + ' English and Tamil');
  }
  assert.match(translations, /Occupied \+ available only; maintenance beds excluded/);
});

// Optional actual AngularJS template integration, using an existing jsdom
// installation supplied by the runner. No dependency installation is needed.
test('bundled AngularJS binds card, donut, overview and empty states in a DOM', { skip: !process.env.HMS_TEST_JSDOM_PATH }, async () => {
  const { JSDOM } = require(process.env.HMS_TEST_JSDOM_PATH);
  const dom = new JSDOM('<!doctype html><div id="test-dashboard" ng-controller="DashboardController">' + template + '</div>',
    { runScripts: 'outside-only', url: 'https://fixture.invalid/' });
  const w = dom.window;
  const errors = [];
  let summary = { occupied_beds: '19', available_beds: '80' };
  const activeCharts = new Map();
  // Capture Chart.js input config without loading a CDN or backend.
  w.Chart = function (canvas, config) {
    this.config = config;
    activeCharts.set(canvas.id, this);
    this.destroy = () => { if (activeCharts.get(canvas.id) === this) activeCharts.delete(canvas.id); };
  };
  w.eval(fs.readFileSync(path.join(frontend, 'lib/angular.min.js'), 'utf8'));
  w.angular.module('hmsApp', [])
    .factory('ApiService', ['$q', $q => ({
      get: (url) => $q.when({ data: url === '/dashboard/summary' ? summary :
        url === '/dashboard/charts/bed-occupancy' ? [{ ward_name: 'Synthetic ward', occupied: '19', available: '80', maintenance: '6' }] : [] }),
    })])
    .factory('ToastService', () => ({ error: (error) => errors.push(error) }))
    .factory('$exceptionHandler', () => (error) => errors.push(error));
  w.eval(translations);
  w.eval(controllerSource);
  const root = w.document.getElementById('test-dashboard');
  const injector = w.angular.bootstrap(root, ['hmsApp']);
  const scope = w.angular.element(root).scope();
  const settle = async () => { await new Promise(resolve => setTimeout(resolve, 90)); injector.get('$rootScope').$digest(); };
  try {
    await settle();
    assert.equal(root.querySelector('.ref-donut-pct').textContent.trim(), '19%');
    assert.match(root.textContent, /Usable beds: 99/);
    assert.match(root.textContent, /19 \/ 99 usable beds occupied/);
    assert.match(root.textContent, /Maintenance: 6/);
    assert.doesNotMatch(root.textContent, /1980/);
    const chart = activeCharts.get('chartBedDonut');
    assert.ok(chart, 'donut canvas exists before creating chart');
    assert.deepEqual(Array.from(chart.config.data.datasets[0].data), [19,80]);
    assert.equal(root.querySelector('.ref-bar [role=progressbar]').getAttribute('aria-valuenow'), '19');
    assert.equal(root.querySelector('#chartBedDonut').getAttribute('aria-label'), '19% of usable beds occupied');
    scope.$apply(() => injector.get('LangService').set('ta'));
    assert.match(root.textContent, /பயன்படுத்தக்கூடிய படுக்கைகள்: 99/);
    assert.match(root.textContent, /பராமரிப்புப் படுக்கைகள் பயன்பாட்டு விகிதத்தில் சேர்க்கப்படவில்லை/);
    scope.$apply(() => injector.get('LangService').set('en'));
    summary = { occupied_beds: 0, available_beds: 0 };
    scope.$apply(() => scope.setRange('Today'));
    await settle();
    assert.equal(root.querySelector('#chartBedDonut'), null);
    assert.match(root.textContent, /No usable beds/);
    assert.equal(activeCharts.has('chartBedDonut'), false);
    summary = { occupied_beds: '19' };
    scope.$apply(() => scope.setRange('Today'));
    await settle();
    assert.match(root.textContent, /Usable bed counts unavailable/);
    assert.doesNotMatch(root.textContent, /NaN|Infinity/);
    summary = { occupied_beds: 19, available_beds: 80 };
    scope.$apply(() => scope.setRange('Today'));
    await settle();
    assert.equal(root.querySelector('.ref-donut-pct').textContent.trim(), '19%');
    assert.deepEqual(Array.from(activeCharts.get('chartBedDonut').config.data.datasets[0].data), [19,80]);
    assert.deepEqual(errors, []);
  } finally { dom.window.close(); }
});

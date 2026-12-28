const test = require('node:test');
const assert = require('node:assert/strict');
const { startApi } = require('./harness');

let api;
test.before(async () => { api = await startApi({ adminReady: true }); });
test.after(async () => { await api?.stop(); });

test('every report works on a new installation without data', async () => {
  const token = (await api.login()).access;
  const { body } = await api.request('GET', '/reports', { token });
  assert.ok(body.data.length >= 19);
  for (const report of body.data) {
    const res = await api.request('GET', `/reports/${report.id}/preview`, { token });
    if (report.needsRecord) {
      assert.equal(res.status, 404, report.id);
      assert.match(res.body.message, /nothing to report on yet/i);
      continue;
    }
    assert.equal(res.status, 200, `${report.id}: ${res.body.message}`);
    assert.ok(res.body.data.pages > 0, report.id);
    for (const format of report.formats) {
      const file = await api.request('GET', `/reports/${report.id}/file?format=${format}`, { token });
      assert.equal(file.status, 200, `${report.id} ${format}: ${file.body.message}`);
    }
  }
});

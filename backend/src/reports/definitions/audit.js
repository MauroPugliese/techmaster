// The activity log: sign-ins, changes and errors.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtPercent, personName, plural, share, ymd } = require('../format');
const { AuditLog, User } = require('../../models');
const { buildAuditLogWhere } = require('../../services/admin-helpers.service');
const { instants } = require('../period');
const { timeBuckets } = require('../shared/time-buckets');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const MAX_ROWS = 20000;
const CHANGES = ['POST', 'PUT', 'PATCH', 'DELETE'];
const VERBS = { GET: 'Read', POST: 'Created or sent', PUT: 'Changed', PATCH: 'Changed', DELETE: 'Deleted' };

const isSignIn = (r) => /\/auth\/login/.test(r.path) || r.action === 'AUTH_LOGIN';
const resultOf = (status) => (status >= 500 ? 'Server error' : status === 401 || status === 403 ? 'Denied' : status >= 400 ? 'Refused' : 'OK');

/** Path without numbers and query, so that the same operation on two records counts as one. */
const operationOf = (r) => `${r.method} ${String(r.path || '').split('?')[0].replace(/\/\d+(?=\/|$)/g, '/…')}`;

const COLUMNS = [
  { key: 'date', label: 'Date', type: 'datetime' }, { key: 'person', label: 'Person' }, { key: 'verb', label: 'Kind' }, { key: 'path', label: 'Address' }, { key: 'result', label: 'Result' }
];

module.exports = {
  id: 'audit',
  title: 'Activity Log Report',
  description: 'Sign-ins, changes, denied requests and errors recorded by the platform.',
  group: 'Administration',
  sections: ['admin'],
  roles: ['admin'],
  period: '30d',
  filters: async () => [
    filters.select('method', 'Kind', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: `${VERBS[m]} (${m})` }))),
    filters.select('status_group', 'Result', [
      { value: '2xx', label: 'OK' }, { value: 'errors', label: 'All errors' }, { value: 'auth', label: 'Denied' }, { value: '4xx', label: 'Refused requests (4xx)' }, { value: '5xx', label: 'Server errors (5xx)' }
    ]),
    await filters.people('user_id', 'Person'),
    filters.search()
  ],

  async build(ctx) {
    const { period } = ctx;
    const where = buildAuditLogWhere(ctx.filters, Op);
    const { from, to } = instants(period);
    if (from || to) where.created_at = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
    const [total, logs] = await Promise.all([
      AuditLog.count({ where }),
      AuditLog.findAll({
        where, attributes: ['id', 'user_id', 'username', 'action', 'ip', 'method', 'path', 'status', 'created_at'],
        include: [{ model: User, as: 'user', attributes: ['first_name', 'last_name'], required: false }],
        order: [['created_at', 'DESC'], ['id', 'DESC']], limit: MAX_ROWS
      })
    ]);
    const rows = logs.map((l) => ({
      date: l.created_at, person: personName(l.user, l.username || 'Not signed in'), method: l.method, verb: VERBS[l.method] || l.method, action: l.action, path: l.path, ip: l.ip || '', status: l.status, result: resultOf(l.status),
      change: CHANGES.includes(l.method) && l.status < 400 && !/\/auth\//.test(l.path)
    }));
    const failed = rows.filter((r) => isSignIn(r) && r.status >= 400);
    const signIns = rows.filter((r) => isSignIn(r) && r.status < 400);
    const denied = rows.filter((r) => r.result === 'Denied' && !isSignIn(r));
    const errors = rows.filter((r) => r.status >= 500);
    const changes = rows.filter((r) => r.change);
    const deletions = changes.filter((r) => r.method === 'DELETE');

    const count = (list, key) => [...list.reduce((map, r) => map.set(key(r), [...(map.get(key(r)) || []), r]), new Map())].map(([name, items]) => ({ name, items })).sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
    const people = count(rows, (r) => r.person).map(({ name, items }) => ({
      name, requests: items.length, signIns: items.filter((r) => isSignIn(r) && r.status < 400).length, changes: items.filter((r) => r.change).length, deletions: items.filter((r) => r.change && r.method === 'DELETE').length,
      errors: items.filter((r) => r.status >= 400).length, last: items[0].date
    }));
    const addresses = count(failed, (r) => r.ip || 'Unknown').map(({ name, items }) => ({ name, tries: items.length, names: [...new Set(items.map((r) => r.person))].join(', '), last: items[0].date }));
    const oldest = rows.length ? ymd(rows[rows.length - 1].date) : ctx.todayYmd;
    const buckets = timeBuckets(period.fromYmd && period.fromYmd > oldest ? period.fromYmd : oldest, period.lastDayYmd);
    const suspicious = addresses.filter((a) => a.tries >= 5);

    return {
      sections: [
        s.summary([
          rows.length
            ? [doc.bold(plural(total, 'request')), ` recorded, from ${plural(people.length, 'person', 'people')}, with ${plural(changes.length, 'change')} to the data. ${fmtPercent(share(rows.filter((r) => r.status < 400).length, rows.length), 1)} of the requests went well.`]
            : 'Nothing was recorded for the chosen period and filters.'
        ], [
          suspicious.length && { text: `${plural(suspicious.length, 'address', 'addresses')} with 5 or more failed sign-ins`, level: 'High', section: 'signins' },
          errors.length && { text: `${plural(errors.length, 'server error')}`, level: 'High', section: 'errors' },
          denied.length && { text: `${plural(denied.length, 'request was', 'requests were')} denied for lack of permission`, level: 'Medium', section: 'errors' },
          deletions.length && { text: `${plural(deletions.length, 'deletion')}`, level: 'Low', section: 'changes' }
        ]),
        s.scope(ctx, {
          covers: 'This report covers the sign-ins, the changes and the reports recorded by the platform. Reading a page is not recorded.',
          rules: ['A request is denied when the person is not signed in or does not have the permission. It is refused when the data sent was not valid.', ...(total > MAX_ROWS ? [`The figures refer to the latest ${MAX_ROWS} of ${total} requests. Choose a shorter period to see all of them.`] : [])]
        }),
        s.keyFigures(ctx, [
          s.figure('Requests', 'number', total), s.figure('People', 'number', people.length), s.figure('Sign-ins', 'number', signIns.length), s.figure('Failed sign-ins', 'number', failed.length),
          s.figure('Changes to the data', 'number', changes.length), s.figure('Denied requests', 'number', denied.length), s.figure('Server errors', 'number', errors.length)
        ], rows.length && buckets.buckets.length > 1 ? [doc.chart(`Requests per ${buckets.unit}`, buckets.labels, [
          { name: 'OK', values: buckets.sum(rows.filter((r) => r.status < 400), (r) => ymd(r.date)) },
          { name: 'Errors', values: buckets.sum(rows.filter((r) => r.status >= 400), (r) => ymd(r.date)) }
        ], { stacked: true })] : []),
        s.section('people', 'Activity by person', [
          doc.table([
            { key: 'name', label: 'Person' }, { key: 'requests', label: 'Requests', type: 'number' }, { key: 'signIns', label: 'Sign-ins', type: 'number' }, { key: 'changes', label: 'Changes', type: 'number' },
            { key: 'deletions', label: 'Deletions', type: 'number' }, { key: 'errors', label: 'Errors', type: 'number' }, { key: 'last', label: 'Last activity', type: 'datetime' }
          ], people, { limit: 40, empty: 'No activity.' })
        ]),
        s.section('signins', 'Failed sign-ins', [
          doc.table([{ key: 'name', label: 'Address (IP)' }, { key: 'tries', label: 'Attempts', type: 'number' }, { key: 'names', label: 'Names used' }, { key: 'last', label: 'Last one', type: 'datetime' }], addresses, { limit: 30, empty: 'No sign-in failed.' })
        ]),
        s.section('changes', 'What was changed', [
          doc.table([{ key: 'name', label: 'Operation' }, { key: 'count', label: 'Times', type: 'number' }, { key: 'who', label: 'By' }],
            count(changes, operationOf).map(({ name, items }) => ({ name, count: items.length, who: [...new Set(items.map((r) => r.person))].join(', ') })), { limit: 30, moreIn: 'The Excel export has every request.', empty: 'Nothing was changed.' })
        ]),
        s.section('errors', 'Denied requests and errors', [
          doc.table(COLUMNS, rows.filter((r) => r.status >= 400 && !isSignIn(r)), { limit: 60, moreIn: 'The Excel export has the full list.', empty: 'No request was denied and there were no errors.' })
        ]),
        s.appendix('Log', COLUMNS, rows, { limit: 200, empty: 'Nothing was recorded.' })
      ],
      sheets: [{ name: 'Activity log', columns: [
        { key: 'date', label: 'Date', type: 'datetime' }, { key: 'person', label: 'Person' }, { key: 'action', label: 'Action' }, { key: 'method', label: 'Method' }, { key: 'path', label: 'Address' },
        { key: 'status', label: 'Status', type: 'number' }, { key: 'result', label: 'Result' }, { key: 'ip', label: 'IP address' }
      ], rows }]
    };
  }
};

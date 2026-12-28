// Work orders of a period: what broke, what is late, how long devices were down, what it cost.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtHours, plural, round1, share, ymd } = require('../format');
const { Asset, Simulator } = require('../../models');
const { computeReliabilityMetrics } = require('../../services/maintenance-helpers.service');
const { loadTesting } = require('../shared/testing-data');
const { timeBuckets } = require('../shared/time-buckets');
const work = require('../shared/maintenance-data');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const inPeriod = (value, period) => {
  const day = ymd(value);
  return Boolean(day) && (!period.fromYmd || day >= period.fromYmd) && (!period.toYmd || day <= period.toYmd);
};

const sum = (rows, key) => rows.reduce((total, r) => total + r[key], 0);

const totalsOf = (records, period, now) => {
  const rows = records.map((r) => work.recordRow(r, now));
  const planned = rows.filter((r) => inPeriod(r.planned, period));
  return {
    rows,
    planned: planned.length,
    completed: rows.filter((r) => inPeriod(r.completed, period)).length,
    downtime: round1(sum(planned, 'downtime')),
    cost: sum(planned, 'cost'),
    corrective: records.filter((r) => r.type === 'CORRECTIVE' && inPeriod(r.scheduled_date, period)).length
  };
};

module.exports = {
  id: 'work-orders',
  title: 'Maintenance Work Orders Report',
  description: 'Open, overdue and completed work orders, downtime, causes and costs.',
  group: 'Maintenance',
  sections: ['maintenance'],
  period: 'month',
  filters: async () => [
    filters.select('status', 'Status', [{ value: 'OPEN', label: 'Open' }, { value: 'OVERDUE', label: 'Overdue' }, ...filters.codes('', '', 'workStatus').options]),
    filters.codes('priority', 'Priority', 'priority'),
    filters.codes('type', 'Type', 'workType'),
    filters.codes('severity', 'Effect on the device', 'severity'),
    filters.deviceKind(),
    await filters.devices({ withOther: true }),
    filters.extra(filters.codes('subsystem_code', 'Component', 'component')),
    filters.extra(filters.select('asset_id', 'Equipment', (await Asset.findAll({ attributes: ['id', 'name'], order: [['name', 'ASC']] })).map((a) => ({ value: String(a.id), label: a.name })))),
    filters.extra(filters.select('is_snag', 'Faults found in use', [{ value: 'true', label: 'Only these' }])),
    filters.extra(filters.select('mel_category', 'Deferred faults (MEL)', [{ value: 'ACTIVE', label: 'Only these' }])),
    filters.search()
  ],

  async build(ctx) {
    const { period, filters: f, now } = ctx;
    const and = [];
    if (f.status === 'OPEN') and.push({ status: { [Op.in]: work.OPEN } });
    else if (f.status === 'OVERDUE') and.push({ status: { [Op.in]: work.OPEN }, scheduled_date: { [Op.lt]: now } });
    else if (f.status) and.push({ status: f.status });
    for (const key of ['priority', 'type', 'severity', 'subsystem_code']) if (f[key]) and.push({ [key]: f[key] });
    if (f.asset_id) and.push({ asset_id: Number(f.asset_id) });
    if (f.is_snag) and.push({ is_snag: true });
    if (f.mel_category) and.push({ mel_category: { [Op.ne]: 'NONE' } });
    if (f.simulator_id) and.push({ simulator_id: Number(f.simulator_id) });
    if (f.station_kind) {
      const ids = (await Simulator.findAll({ where: { station_kind: f.station_kind }, attributes: ['id'], raw: true })).map((d) => d.id);
      and.push({ simulator_id: { [Op.in]: ids } });
    }
    if (f.search) and.push({ [Op.or]: ['title', 'description', 'findings', 'component_name', 'part_number'].map((key) => ({ [key]: filters.like(f.search) })) });

    const [records, before, testing] = await Promise.all([
      work.loadRecords({ [Op.and]: [...and, work.periodWhere(period)] }),
      period.previous ? work.loadRecords({ [Op.and]: [...and, work.periodWhere(period.previous)] }) : [],
      loadTesting(period, { kind: f.station_kind || null, simulatorId: f.simulator_id ? Number(f.simulator_id) : null })
    ]);
    const current = totalsOf(records, period, now);
    const { rows } = current;
    const then = before.length ? totalsOf(before, period.previous, now) : null;
    const open = records.filter(work.isOpen).sort(work.byUrgency);
    const late = rows.filter((r) => r.overdue);
    const inRange = records.filter((r) => inPeriod(r.scheduled_date, period));
    const reliability = computeReliabilityMetrics(inRange.map((r) => r.get({ plain: true })), testing.total.hours, now);
    const urgent = open.filter((r) => ['HIGH', 'CRITICAL'].includes(r.priority) || r.severity === 'AOG' || late.some((l) => l.id === r.id));
    const down = open.filter((r) => r.severity === 'AOG');
    const unassigned = open.filter((r) => !r.technician);

    const groupBy = (key) => {
      const groups = new Map();
      for (const r of rows) {
        const name = r[key] || 'Not specified';
        const g = groups.get(name) || { name, total: 0, open: 0, corrective: 0, downtime: 0, cost: 0 };
        g.total += 1;
        if (r.open) g.open += 1;
        if (r.type === 'Corrective') g.corrective += 1;
        if (inPeriod(r.planned, period)) { g.downtime += r.downtime; g.cost += r.cost; }
        groups.set(name, g);
      }
      return [...groups.values()].sort((a, b) => b.total - a.total || b.downtime - a.downtime || a.name.localeCompare(b.name));
    };
    const byDevice = groupBy('target');
    const byComponent = groupBy('component');
    const mostFaults = byComponent.find((g) => g.name !== 'Not specified' && g.corrective > 0);

    const first = rows.map((r) => ymd(r.planned)).filter(Boolean).sort()[0];
    const buckets = timeBuckets(period.fromYmd || first || ctx.todayYmd, period.lastDayYmd);
    const statuses = ['Scheduled', 'In progress', 'Deferred'];
    const priorities = ['Critical', 'High', 'Medium', 'Low'];

    return {
      sections: [
        s.summary([
          rows.length
            ? [doc.bold(plural(rows.length, 'work order')), ` in this period: ${current.completed} completed and ${open.length} still open, ${late.length} of them overdue. `,
              `The devices were down for ${fmtHours(current.downtime)}.`]
            : 'There are no work orders for this period.',
          mostFaults ? `The component with the most repairs is “${mostFaults.name}” (${mostFaults.corrective}).` : null
        ], [
          down.length && { text: `${plural(down.length, 'open work order keeps a device', 'open work orders keep a device')} down`, level: 'High', section: 'findings' },
          late.length && { text: `${plural(late.length, 'work order is', 'work orders are')} overdue`, level: 'High', section: 'findings' },
          reliability.melExpiringSoonCount && { text: `${plural(reliability.melExpiringSoonCount, 'deferral expires', 'deferrals expire')} within 7 days`, level: 'High', section: 'open' },
          unassigned.length && { text: `${plural(unassigned.length, 'open work order has', 'open work orders have')} no technician`, level: 'Medium', section: 'open' }
        ]),
        s.scope(ctx, {
          covers: 'This report covers the work orders planned or completed in the period, and those that were already open before it.',
          rules: [
            'Downtime and cost belong to the period in which the work order was planned.',
            'A work order is overdue when it is open after its planned date.',
            'Average repair time is the downtime of the corrective work orders. Hours between faults are the testing hours divided by the corrective work orders.'
          ],
          compared: Boolean(then)
        }),
        s.keyFigures(ctx, [
          s.figure('Work orders planned', 'number', current.planned, then?.planned),
          s.figure('Work orders completed', 'number', current.completed, then?.completed),
          s.figure('Repairs (corrective)', 'number', current.corrective, then?.corrective),
          s.figure('Downtime', 'hours', current.downtime, then?.downtime),
          s.figure('Cost', 'money', current.cost, then?.cost),
          s.figure('Average repair time', 'hours', reliability.mttrHours),
          reliability.mtbfHours !== null && s.figure('Testing hours between faults', 'hours', reliability.mtbfHours)
        ], rows.length ? [doc.chart(`Work orders per ${buckets.unit}`, buckets.labels, [
          { name: 'Planned', values: buckets.sum(rows, (r) => ymd(r.planned)) },
          { name: 'Completed', values: buckets.sum(rows, (r) => ymd(r.completed)) }
        ])] : []),
        s.section('open', 'Open work', [
          doc.text(open.length ? `${plural(open.length, 'work order is', 'work orders are')} open. The table shows them by priority and status.` : 'No work order is open.'),
          open.length ? doc.table([
            { key: 'priority', label: 'Priority' }, ...statuses.map((name) => ({ key: name, label: name, type: 'number' })),
            { key: 'late', label: 'Overdue', type: 'number' }, { key: 'total', label: 'Total', type: 'number' }
          ], priorities.map((priority) => {
            const list = rows.filter((r) => r.open && r.priority === priority);
            return { priority, ...Object.fromEntries(statuses.map((name) => [name, list.filter((r) => r.raw_status === name).length])), late: list.filter((r) => r.overdue).length, total: list.length };
          }).filter((r) => r.total), { compact: false }) : null
        ]),
        s.section('devices', 'Work by device', [
          doc.table([
            { key: 'name', label: 'Device or asset' }, { key: 'total', label: 'Work orders', type: 'number' }, { key: 'open', label: 'Open', type: 'number' },
            { key: 'corrective', label: 'Repairs', type: 'number' }, { key: 'downtime', label: 'Downtime (h)', type: 'hours' }, { key: 'cost', label: 'Cost', type: 'money', decimals: 0 }
          ], byDevice, { compact: false, limit: 30, empty: 'No work orders.', totals: { name: 'Total', total: rows.length, open: open.length, corrective: sum(byDevice, 'corrective'), downtime: current.downtime, cost: current.cost } })
        ]),
        s.section('causes', 'What needed work', [
          doc.table([
            { key: 'name', label: 'Component' }, { key: 'total', label: 'Work orders', type: 'number' }, { key: 'corrective', label: 'Repairs', type: 'number' },
            { key: 'share', label: 'Share', type: 'percent' }, { key: 'downtime', label: 'Downtime (h)', type: 'hours' }
          ], byComponent.map((g) => ({ ...g, share: share(g.total, rows.length) })), { empty: 'No work orders.' })
        ]),
        s.section('costs', 'Costs', [
          doc.table([
            { key: 'type', label: 'Type of work' }, { key: 'count', label: 'Work orders', type: 'number' }, { key: 'parts', label: 'Parts', type: 'money' }, { key: 'labour', label: 'Labour', type: 'money' }, { key: 'cost', label: 'Total', type: 'money' }
          ], [...new Set(rows.map((r) => r.type))].map((type) => {
            const list = rows.filter((r) => r.type === type && inPeriod(r.planned, period));
            return { type, count: list.length, parts: sum(list, 'parts_cost'), labour: sum(list, 'labor_cost'), cost: sum(list, 'cost') };
          }).sort((a, b) => b.cost - a.cost), {
            empty: 'No costs.', totals: { type: 'Total', count: current.planned, parts: sum(rows.filter((r) => inPeriod(r.planned, period)), 'parts_cost'), labour: sum(rows.filter((r) => inPeriod(r.planned, period)), 'labor_cost'), cost: current.cost }
          })
        ]),
        s.findings('Detailed findings', urgent.length ? 'Open work orders that are urgent, overdue, or keep a device down.' : null,
          urgent.slice(0, 25).map((r) => work.recordCard(r, now)), 'No open work order is urgent or overdue.'),
        s.appendix('Work orders', work.REGISTER_COLUMNS, rows, { empty: 'No work orders.' })
      ],
      sheets: [{ name: 'Work orders', columns: work.SHEET_COLUMNS, rows }]
    };
  }
};

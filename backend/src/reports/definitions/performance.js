// Performance of the centre over a period: use, reliability, maintenance, parts and team.

const doc = require('../document');
const { fmtHours, fmtMoney, fmtPercent, label, num, plural, round1, share, ymd } = require('../format');
const { computeReliabilityMetrics } = require('../../services/maintenance-helpers.service');
const { KINDS, RULES, kindOf, loadDevices, loadTesting } = require('../shared/testing-data');
const work = require('../shared/maintenance-data');
const { loadPlanned, plannedTotals } = require('../shared/planned-data');
const { loadRoster, rosterTotals } = require('../shared/roster-data');
const { issued, loadMovements } = require('../shared/stock-data');
const tasksData = require('../shared/task-data');
const { timeBuckets } = require('../shared/time-buckets');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const within = (value, range) => { const d = ymd(value); return Boolean(d) && (!range.fromYmd || d >= range.fromYmd) && (!range.toYmd || d <= range.toYmd); };
const total = (rows, pick) => rows.reduce((sum, r) => sum + (Number(pick(r)) || 0), 0);

module.exports = {
  id: 'performance',
  title: 'Performance Report',
  description: 'Use of the devices, reliability, maintenance, parts and team, compared with the period before.',
  group: 'Overview',
  sections: ['analytics'],
  period: '90d',
  filters: () => [filters.deviceKind()],

  async build(ctx) {
    const { now, period, todayYmd } = ctx;
    const kind = kindOf(ctx.filters.station_kind);
    const devices = await loadDevices(kind);
    const ids = new Set(devices.map((d) => Number(d.id)));
    const see = { work: ctx.can('maintenance'), team: ctx.can('shifts') && !kind, stock: ctx.can('warehouse'), tasks: ctx.can('tasks') && !kind };

    /** Everything except the testing hours, for a period or for the one before it. */
    const load = async (range, hours) => {
      const to = range.toYmd && range.toYmd < todayYmd ? range.toYmd : todayYmd;
      const [records, planned, movements, roster, tasks] = await Promise.all([
        see.work ? work.loadRecords(work.periodWhere(range)) : [],
        see.work && !kind && range.fromYmd ? loadPlanned(range.fromYmd, to, todayYmd) : [],
        see.stock ? loadMovements(range) : [],
        see.team ? loadRoster({ fromYmd: range.fromYmd, toYmd: to }) : [],
        see.tasks ? tasksData.loadTasks(ctx.user, tasksData.periodWhere(range), { archived: 'all', now }) : []
      ]);
      const mine = records.filter((r) => within(r.scheduled_date, range) && (!kind || ids.has(Number(r.simulator_id))));
      const reliability = computeReliabilityMetrics(mine.map((r) => r.get({ plain: true })), hours, now);
      const done = tasks.filter((t) => t.statusCode === 'DONE' && within(t.completed || t.due, range));
      const timed = done.filter((t) => t.on_time !== null);
      const used = issued(movements).filter((m) => !kind || devices.some((d) => d.bay_code === m.device));
      return {
        records: mine, rows: mine.map((r) => ({ ...work.recordRow(r, now), device_id: Number(r.simulator_id), corrective: r.type === 'CORRECTIVE' || Boolean(r.is_snag) })), reliability, used,
        downtime: round1(total(mine, (r) => r.downtime_hours)), cost: total(mine, (r) => r.cost), planned: plannedTotals(planned, todayYmd), parts: total(used, (m) => m.cost),
        roster: rosterTotals(roster), done: done.length, onTime: share(timed.filter((t) => t.on_time).length, timed.length), count: mine.length + movements.length + roster.length + done.length
      };
    };

    const testing = await loadTesting(period, { kind });
    const [current, before] = await Promise.all([load(period, testing.total.hours), period.previous ? load(period.previous, testing.previous?.hours || 0) : null]);
    const then = before && (before.count || testing.previous) ? before : null;
    const old = testing.previous;

    const deviceRows = devices.map((d) => {
      const id = Number(d.id);
      const t = testing.byDevice.get(id);
      const jobs = current.rows.filter((r) => r.device_id === id);
      const faults = jobs.filter((r) => r.corrective).length;
      return {
        device: d.bay_code, name: d.name, kind: label('station', d.station_kind), hours: t?.hours || 0, sessions: t?.sessions || 0, utilisation: t?.utilisation ?? null, daysDown: t?.daysDown || 0,
        faults, downtime: round1(total(jobs, (r) => r.downtime)), between: faults && t?.hours ? round1(t.hours / faults) : null, cost: total(jobs, (r) => r.cost)
      };
    });
    const best = [...deviceRows].sort((a, b) => (b.utilisation ?? -1) - (a.utilisation ?? -1))[0];
    const idle = deviceRows.filter((r) => (r.utilisation ?? 0) < 25);
    const weak = [...deviceRows].filter((r) => r.faults > 0).sort((a, b) => b.downtime - a.downtime || b.faults - a.faults)[0];
    const components = [...new Set(current.rows.filter((r) => r.corrective).map((r) => r.component || 'Not specified'))].map((name) => {
      const list = current.rows.filter((r) => r.corrective && (r.component || 'Not specified') === name);
      return { name, faults: list.length, downtime: round1(total(list, (r) => r.downtime)), cost: total(list, (r) => r.cost), devices: [...new Set(list.map((r) => r.target))].filter(Boolean).join(', ') };
    }).sort((a, b) => b.downtime - a.downtime || b.faults - a.faults);
    const corrective = current.rows.filter((r) => r.corrective).length;
    const partsBy = [...new Set(current.used.map((m) => m.device || 'Not for a device'))].map((name) => {
      const list = current.used.filter((m) => (m.device || 'Not for a device') === name);
      return { name, pieces: total(list, (m) => m.quantity), cost: total(list, (m) => m.cost) };
    }).sort((a, b) => b.cost - a.cost);

    const first = [testing.firstDay, ...current.rows.map((r) => ymd(r.planned))].filter(Boolean).sort()[0];
    const buckets = timeBuckets(period.fromYmd || first || todayYmd, period.lastDayYmd);
    const kindsShown = KINDS.filter((k) => devices.some((d) => d.station_kind === k));
    const hours = kindsShown.map((k) => ({ name: label('stations', k), values: buckets.sum(testing.entries.filter((e) => e.station_kind === k), (e) => e.log_date, (e) => e.minutes / 60) }));
    const faultsPer = buckets.sum(current.rows.filter((r) => r.corrective), (r) => ymd(r.planned));
    const downtimePer = buckets.sum(current.rows, (r) => ymd(r.planned), (r) => r.downtime);
    const trend = buckets.buckets.map((b, i) => ({ period: b.label, key: b.key, hours: round1(total(hours, (h) => h.values[i])), faults: faultsPer[i], downtime: round1(downtimePer[i]) }));
    const unitName = `${buckets.unit[0].toUpperCase()}${buckets.unit.slice(1)}`;
    const drop = old && old.utilisation !== null && testing.total.utilisation !== null ? testing.total.utilisation - old.utilisation : 0;

    return {
      sections: [
        s.summary([
          testing.total.sessions
            ? ['The test devices worked for ', doc.bold(fmtHours(testing.total.hours)), ` with a utilisation of ${fmtPercent(testing.total.utilisation)}. ${best?.utilisation ? `${best.device} was used the most, for ${fmtPercent(best.utilisation)} of its planned hours.` : ''}`]
            : 'No testing hours were recorded in this period.',
          see.work ? `Maintenance: ${plural(corrective, 'fault')} and ${fmtHours(current.downtime)} of downtime, for a cost of ${fmtMoney(current.cost, 0)}. ${weak?.downtime ? `${weak.device} was down the longest.` : ''}` : null
        ], [
          drop <= -5 && { text: `Utilisation fell by ${Math.abs(drop).toFixed(1)} points compared with the period before`, level: 'High', section: 'figures' },
          current.reliability.melExpiringSoonCount && { text: `${plural(current.reliability.melExpiringSoonCount, 'deferral expires', 'deferrals expire')} within 7 days`, level: 'High', section: 'reliability' },
          idle.length && { text: `${plural(idle.length, 'device was', 'devices were')} used for less than 25% of the planned hours`, level: 'Medium', section: 'devices' },
          see.work && current.planned.rate !== null && current.planned.rate < 80 && { text: `Only ${fmtPercent(current.planned.rate)} of the planned maintenance due was done`, level: 'Medium', section: 'maintenance' },
          see.tasks && current.onTime !== null && current.onTime < 80 && { text: `Only ${fmtPercent(current.onTime)} of the tasks were completed on time`, level: 'Medium', section: 'team' }
        ]),
        s.scope(ctx, {
          covers: `This report covers ${plural(devices.length, 'test device')} and the work of the centre around them.`,
          rules: [...RULES, 'Hours between faults are the testing hours divided by the corrective work orders. Average repair time is their downtime.', 'Downtime and cost belong to the period in which the work order was planned.'],
          compared: Boolean(then)
        }),
        s.keyFigures(ctx, [
          s.figure('Testing hours', 'hours', testing.total.hours, old?.hours),
          s.figure('Utilisation', 'percent', testing.total.utilisation, old?.utilisation ?? undefined),
          s.figure('Test sessions', 'number', testing.total.sessions, old?.sessions),
          s.figure('Device days not available', 'number', testing.total.daysDown, old?.daysDown),
          see.work && s.figure('Faults repaired or open', 'number', corrective, then ? then.rows.filter((r) => r.corrective).length : undefined),
          see.work && s.figure('Downtime', 'hours', current.downtime, then?.downtime),
          see.work && s.figure('Average repair time', 'hours', current.reliability.mttrHours, then?.reliability.mttrHours),
          see.work && current.reliability.mtbfHours !== null && s.figure('Testing hours between faults', 'hours', current.reliability.mtbfHours, num(then?.reliability.mtbfHours) ?? undefined),
          see.work && s.figure('Cost of maintenance', 'money', current.cost, then?.cost),
          see.work && !kind && current.planned.rate !== null && s.figure('Planned maintenance done', 'percent', current.planned.rate, then?.planned.rate ?? undefined),
          see.stock && s.figure('Value of the parts used', 'money', current.parts, then?.parts),
          see.team && s.figure('Hours of work of the team', 'hours', current.roster.hours, then?.roster.hours),
          see.tasks && s.figure('Tasks completed', 'number', current.done, then?.done),
          see.tasks && current.onTime !== null && s.figure('Tasks completed on time', 'percent', current.onTime, then?.onTime ?? undefined)
        ]),
        s.section('trend', 'Trend', [
          testing.total.sessions ? doc.chart(`Testing hours per ${buckets.unit}`, buckets.labels, hours, { stacked: hours.length > 1, decimals: 1 }) : doc.text('No testing hours were recorded in this period.'),
          see.work && corrective ? doc.chart(`Faults per ${buckets.unit}`, buckets.labels, [{ name: 'Faults', values: faultsPer }]) : null
        ]),
        s.section('devices', 'Use and reliability of the devices', [
          doc.table([
            { key: 'device', label: 'Device' }, { key: 'kind', label: 'Type' }, { key: 'hours', label: 'Testing (h)', type: 'hours' }, { key: 'utilisation', label: 'Utilisation', type: 'percent' }, { key: 'daysDown', label: 'Days not available', type: 'number' },
            ...(see.work ? [{ key: 'faults', label: 'Faults', type: 'number' }, { key: 'downtime', label: 'Downtime (h)', type: 'hours' }, { key: 'cost', label: 'Cost', type: 'money', decimals: 0 }] : [])
          ], deviceRows, { empty: 'There are no test devices.', totals: { device: 'Total', hours: testing.total.hours, utilisation: testing.total.utilisation ?? undefined, daysDown: testing.total.daysDown, faults: total(deviceRows, (r) => r.faults), downtime: round1(total(deviceRows, (r) => r.downtime)), cost: total(deviceRows, (r) => r.cost) } })
        ]),
        see.work ? s.section('reliability', 'What breaks most', [
          doc.table([
            { key: 'name', label: 'Component' }, { key: 'faults', label: 'Faults', type: 'number' }, { key: 'downtime', label: 'Downtime (h)', type: 'hours' }, { key: 'cost', label: 'Cost', type: 'money', decimals: 0 }, { key: 'devices', label: 'On' }
          ], components, { limit: 15, empty: 'There were no faults in the period.' })
        ]) : null,
        see.work ? s.section('maintenance', 'Maintenance', [
          doc.table([{ key: 'name', label: 'Type of work' }, { key: 'count', label: 'Work orders', type: 'number' }, { key: 'share', label: 'Share', type: 'percent' }, { key: 'downtime', label: 'Downtime (h)', type: 'hours' }, { key: 'cost', label: 'Cost', type: 'money', decimals: 0 }],
            [...new Set(current.rows.map((r) => r.type))].map((name) => {
              const list = current.rows.filter((r) => r.type === name);
              return { name, count: list.length, share: share(list.length, current.rows.length), downtime: round1(total(list, (r) => r.downtime)), cost: total(list, (r) => r.cost) };
            }).sort((a, b) => b.count - a.count), { empty: 'There were no work orders in the period.' }),
          !kind && current.planned.total ? doc.text(`Of the planned maintenance due in the period, ${fmtPercent(current.planned.rate)} was done and ${plural(current.planned.late, 'activity is', 'activities are')} late.`) : null
        ]) : null,
        see.stock ? s.section('parts', 'Parts used', [
          doc.table([{ key: 'name', label: 'Used on' }, { key: 'pieces', label: 'Pieces', type: 'number' }, { key: 'cost', label: 'Value', type: 'money', decimals: 0 }], partsBy, { limit: 20, empty: 'No part was used in the period.' })
        ]) : null,
        see.team || see.tasks ? s.section('team', 'Team', [
          doc.table([{ key: 'measure', label: 'Measure' }, { key: 'value', label: 'This period', align: 'right' }], [
            ...(see.team ? [{ measure: 'Shifts', value: String(current.roster.shifts) }, { measure: 'Hours of work', value: fmtHours(current.roster.hours) }, { measure: 'Overtime', value: fmtHours(current.roster.overtime) }, { measure: 'Days of leave', value: String(current.roster.leave) }, { measure: 'Absences', value: String(current.roster.absences) }] : []),
            ...(see.tasks ? [{ measure: 'Tasks completed', value: String(current.done) }, { measure: 'Completed on time', value: current.onTime === null ? '–' : fmtPercent(current.onTime) }] : [])
          ])
        ]) : null
      ].filter(Boolean),
      sheets: [
        { name: 'Devices', columns: [
          { key: 'device', label: 'Device' }, { key: 'name', label: 'Name' }, { key: 'kind', label: 'Type' }, { key: 'hours', label: 'Testing hours', type: 'hours' }, { key: 'sessions', label: 'Sessions', type: 'number' }, { key: 'utilisation', label: 'Utilisation (%)', type: 'percent' }, { key: 'daysDown', label: 'Days not available', type: 'number' },
          ...(see.work ? [{ key: 'faults', label: 'Faults', type: 'number' }, { key: 'downtime', label: 'Downtime (h)', type: 'hours' }, { key: 'between', label: 'Testing hours between faults', type: 'hours' }, { key: 'cost', label: 'Cost (EUR)', type: 'money' }] : [])
        ], rows: deviceRows },
        { name: 'Trend', columns: [{ key: 'period', label: unitName }, { key: 'hours', label: 'Testing hours', type: 'hours' }, ...(see.work ? [{ key: 'faults', label: 'Faults', type: 'number' }, { key: 'downtime', label: 'Downtime (h)', type: 'hours' }] : [])], rows: trend },
        ...(see.work ? [{ name: 'Components', columns: [{ key: 'name', label: 'Component' }, { key: 'faults', label: 'Faults', type: 'number' }, { key: 'downtime', label: 'Downtime (h)', type: 'hours' }, { key: 'cost', label: 'Cost (EUR)', type: 'money' }, { key: 'devices', label: 'Devices' }], rows: components }] : [])
      ]
    };
  }
};

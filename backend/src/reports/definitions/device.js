// Everything about one device: identity, use, faults, components and tests.

const doc = require('../document');
const { fmtDate, fmtHours, fmtPercent, label, plural, round1 } = require('../format');
const { Simulator, SimulatorQtgRecord, SimulatorSubsystem } = require('../../models');
const { computeStationHoursSummary } = require('../../services/simulator-helpers.service');
const { RULES, loadDevices, loadEntries, loadTesting } = require('../shared/testing-data');
const { timeBuckets } = require('../shared/time-buckets');
const work = require('../shared/maintenance-data');
const s = require('../shared/sections');
const { entryRow, ENTRY_COLUMNS } = require('./test-operations');
const { stateOf } = require('./test-devices');
const { QTG_COLUMNS, qtgRow } = require('./qtg');

module.exports = {
  id: 'device',
  title: 'Device Report',
  description: 'One device: identity, use, open faults, work history, components and tests.',
  group: 'Testing',
  sections: ['simulators'],
  period: '90d',
  needsRecord: {
    label: 'Device',
    options: async () => (await loadDevices()).map((d) => ({ value: String(d.id), label: d.name === d.bay_code ? d.bay_code : `${d.bay_code} – ${d.name}` }))
  },

  async build(ctx) {
    const device = await Simulator.findByPk(ctx.recordId);
    if (!device) return null;
    const simulatorId = Number(device.id);
    const { period } = ctx;
    const [testing, allEntries, components, qtg, records] = await Promise.all([
      loadTesting(period, { simulatorId }),
      loadEntries({ simulatorId }),
      SimulatorSubsystem.findAll({ where: { simulator_id: simulatorId }, order: [['installed_at', 'DESC']] }),
      SimulatorQtgRecord.findAll({ where: { simulator_id: simulatorId }, order: [['year', 'DESC'], ['quarter', 'DESC'], ['test_code', 'ASC']] }),
      ctx.can('maintenance') ? work.loadRecords({ simulator_id: simulatorId, ...work.periodWhere(period) }) : []
    ]);
    const state = stateOf(device, allEntries.filter((e) => e.log_date === ctx.todayYmd));
    const open = records.filter(work.isOpen).sort(work.byUrgency);
    const workRows = records.map((r) => work.recordRow(r, ctx.now));
    const downtime = round1(workRows.reduce((sum, r) => sum + r.downtime, 0));
    const sessions = testing.entries.map(entryRow).filter((r) => r.usage_status === 'IN_USE').reverse();
    const failed = qtg.filter((q) => q.status === 'FAILED');
    const buckets = timeBuckets(period.fromYmd || testing.firstDay || ctx.todayYmd, period.lastDayYmd);

    const componentRows = components.filter((c) => c.is_replaced !== false).map((c) => {
      const hours = computeStationHoursSummary(device, allEntries, { fromDate: c.installed_at || c.created_at, now: ctx.now });
      return {
        name: c.name, code: label('component', c.subsystem_code), part: c.part_number || '', serial: c.serial_number || '', previous: c.previous_serial_number || '',
        installed: c.installed_at, count: c.replacement_count || 1, testing: hours.testing_hours, power: hours.effective_power_on_hours, reason: c.replacement_reason || '', status: label('componentStatus', c.status)
      };
    });
    const { total, previous } = testing;
    const isOut = ['Down', 'In maintenance', 'Not available'].includes(state);

    return {
      title: `Device Report ${device.bay_code}`,
      subtitle: `${device.name === device.bay_code ? label('station', device.station_kind) : device.name}, ${period.label}`,
      fileName: `Device Report ${device.bay_code}`,
      sections: [
        s.summary([
          [`${device.bay_code} is `, doc.bold(state.toLowerCase()), ` today. In the period it tested for ${fmtHours(total.hours)} in ${plural(total.sessions, 'session')}${total.utilisation === null ? '' : `, with a utilisation of ${fmtPercent(total.utilisation)}`}.`],
          ctx.can('maintenance') ? `${plural(records.length, 'work order')} in the period, ${open.length} still open, with ${fmtHours(downtime)} of downtime.` : null
        ], [
          isOut && { text: `The device cannot be used: ${state.toLowerCase()}`, level: 'High', section: open.length ? 'findings' : 'identity' },
          open.filter((w) => ['HIGH', 'CRITICAL'].includes(w.priority)).length && { text: `${plural(open.filter((w) => ['HIGH', 'CRITICAL'].includes(w.priority)).length, 'urgent work order')} open`, level: 'High', section: 'findings' },
          (device.limitations_mel || '').trim() && { text: 'The device works with limitations', level: 'Medium', section: 'identity' },
          failed.length && { text: `${plural(failed.length, 'qualification test')} failed`, level: 'High', section: 'qtg' }
        ]),
        s.section('identity', 'The device', [
          doc.facts([
            ['Device', device.bay_code], ['Name', device.name], ['Type', label('station', device.station_kind)], ['State today', state],
            ['Model', device.aircraft_type], ['Manufacturer', device.manufacturer], ['Serial number', device.serial_number], ['Software', device.software_load],
            ['IOS configuration', device.ios_config], ['Navigation data', device.airac_cycle],
            ...(device.certificate_code || device.certificate_expiry ? [['Certificate', device.certificate_code], ['Valid until', fmtDate(device.certificate_expiry)]] : []),
            ['Report period', period.label], ['Prepared on', ctx.printedOn]
          ]),
          (device.limitations_mel || '').trim() ? doc.heading('Limitations in force') : null,
          (device.limitations_mel || '').trim() ? doc.text(device.limitations_mel) : null,
          (device.notes || '').trim() ? doc.heading('Notes') : null,
          (device.notes || '').trim() ? doc.text(device.notes) : null
        ]),
        s.keyFigures(ctx, [
          s.figure('Testing hours', 'hours', total.hours, previous?.hours),
          s.figure('Test sessions', 'number', total.sessions, previous?.sessions),
          s.figure('Utilisation', 'percent', total.utilisation, previous?.utilisation),
          s.figure('Days not available', 'number', total.daysDown, previous?.daysDown),
          ctx.can('maintenance') && s.figure('Work orders', 'number', records.length),
          ctx.can('maintenance') && s.figure('Downtime', 'hours', downtime)
        ], [
          total.sessions ? doc.chart(`Testing hours per ${buckets.unit}`, buckets.labels, [{ name: 'Testing hours', values: buckets.sum(testing.entries, (e) => e.log_date, (e) => e.minutes / 60) }], { decimals: 1 }) : null,
          doc.heading('How the hours are calculated'), doc.list(RULES)
        ].filter(Boolean)),
        s.section('components', 'Replaced components', [
          doc.table([
            { key: 'name', label: 'Component' }, { key: 'installed', label: 'Installed', type: 'date' }, { key: 'serial', label: 'Serial number' },
            { key: 'testing', label: 'Testing since (h)', type: 'hours' }, { key: 'power', label: 'Powered since (h)', type: 'hours' }, { key: 'reason', label: 'Reason' }
          ], componentRows, { empty: 'No component has been replaced on this device.', compact: true })
        ]),
        qtg.length ? s.section('qtg', 'Qualification tests', [doc.table(QTG_COLUMNS.filter((c) => c.key !== 'device'), qtg.map((q) => qtgRow(q, device)), { limit: 60 })]) : null,
        s.section('sessions', 'Test sessions', [
          doc.table([
            { key: 'log_date', label: 'Date', type: 'date' }, { key: 'shift', label: 'Shift' }, { key: 'time', label: 'Time' }, { key: 'hours', label: 'Hours', type: 'hours' }, { key: 'program', label: 'Programme or mission' }
          ], sessions, { limit: 60, moreIn: 'The Excel export has the full list.', empty: 'No test session in this period.' })
        ]),
        ctx.can('maintenance') ? s.findings('Open work orders', null, open.map((w) => work.recordCard(w, ctx.now)), 'There are no open work orders on this device.') : null,
        ctx.can('maintenance') ? s.appendix('Work orders of the period', work.REGISTER_COLUMNS.filter((c) => c.key !== 'target'), workRows, { empty: 'No work order in this period.' }) : null
      ].filter(Boolean),
      sheets: [
        { name: 'Shift entries', columns: ENTRY_COLUMNS, rows: testing.entries.map(entryRow) },
        ...(ctx.can('maintenance') ? [{ name: 'Work orders', columns: work.SHEET_COLUMNS, rows: workRows }] : []),
        { name: 'Replaced components', columns: [
          { key: 'name', label: 'Component' }, { key: 'code', label: 'Category' }, { key: 'status', label: 'Status' }, { key: 'installed', label: 'Installed', type: 'date' }, { key: 'part', label: 'Part number' },
          { key: 'serial', label: 'Serial number' }, { key: 'previous', label: 'Previous serial number' }, { key: 'count', label: 'Replacements', type: 'number' },
          { key: 'testing', label: 'Testing hours since', type: 'hours' }, { key: 'power', label: 'Hours powered on since', type: 'hours' }, { key: 'reason', label: 'Reason' }
        ], rows: componentRows },
        ...(qtg.length ? [{ name: 'Qualification tests', columns: QTG_COLUMNS, rows: qtg.map((q) => qtgRow(q, device)) }] : [])
      ]
    };
  }
};

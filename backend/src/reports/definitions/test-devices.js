// The test devices today: which can be used, what is wrong with the others, what was replaced.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtHours, joinWords, label, num, plural, share, ymd } = require('../format');
const { SimulatorSubsystem } = require('../../models');
const { aggregateFleetReplacedComponents, computeCertificateStatus, summarizeStationDay } = require('../../services/simulator-helpers.service');
const { KINDS, RULES, kindOf, loadDevices, loadEntries, loadTesting } = require('../shared/testing-data');
const work = require('../shared/maintenance-data');
const filters = require('../shared/filters');
const s = require('../shared/sections');

/** One word for the state of a device: a fault counts more than the test sheet of the day. */
const stateOf = (device, todayEntries) => {
  if (['AOG', 'MAINTENANCE'].includes(device.status)) return label('deviceStatus', device.status);
  const { status } = summarizeStationDay(device, todayEntries);
  if (device.status === 'DEGRADED' && status !== 'NA') return label('deviceStatus', device.status);
  return label('usage', status);
};
/** The groups of the Test Devices page. */
const STATUS_GROUPS = [
  { value: 'READY_GROUP', label: 'Ready to use', statuses: ['READY', 'IN_SORTIE', 'PRE_FLIGHT'] },
  { value: 'ATTENTION_GROUP', label: 'To check', statuses: ['DEGRADED', 'MAINTENANCE', 'AOG'] }
];
const isAvailable = (state) => ['Ready', 'In use', 'Degraded'].includes(state);

module.exports = {
  id: 'test-devices',
  title: 'Test Devices Report',
  description: 'State of every test device, open faults, use in the period and replaced components.',
  group: 'Testing',
  sections: ['simulators'],
  period: 'month',
  filters: () => [
    filters.deviceKind(),
    filters.extra(filters.select('status', 'State', [...STATUS_GROUPS, ...filters.codes('', '', 'deviceStatus').options])),
    filters.extra(filters.search())
  ],

  async build(ctx) {
    const { status, search } = ctx.filters;
    const statuses = STATUS_GROUPS.find((g) => g.value === status)?.statuses || (status ? [status] : null);
    const text = (search || '').toLowerCase();
    const devices = (await loadDevices(kindOf(ctx.filters.station_kind))).filter((d) => (!statuses || statuses.includes(d.status))
      && [d.code, d.name, d.bay_code, d.aircraft_type].join(' ').toLowerCase().includes(text));
    const ids = devices.map((d) => Number(d.id));
    const [testing, allEntries, components, openWork] = await Promise.all([
      loadTesting(ctx.period, { deviceIds: ids }),
      loadEntries({ deviceIds: ids }),
      SimulatorSubsystem.findAll({ where: { simulator_id: { [Op.in]: ids } } }),
      ctx.can('maintenance') ? work.loadRecords({ simulator_id: { [Op.in]: ids }, status: { [Op.in]: work.OPEN } }) : []
    ]);
    const entriesBy = new Map(ids.map((id) => [id, []]));
    for (const e of allEntries) entriesBy.get(Number(e.simulator_id))?.push(e);

    const rows = devices.map((d) => {
      const id = Number(d.id);
      const state = stateOf(d, entriesBy.get(id).filter((e) => e.log_date === ctx.todayYmd));
      const open = openWork.filter((w) => Number(w.simulator_id) === id);
      const t = testing.byDevice.get(id);
      const certificate = computeCertificateStatus(d.certificate_expiry, ctx.now);
      return {
        device: d.bay_code, name: d.name, kind: label('station', d.station_kind), kindCode: d.station_kind, state,
        available: isAvailable(state), open: open.length, urgent: open.filter((w) => ['HIGH', 'CRITICAL'].includes(w.priority)).length,
        hours: t?.hours || 0, utilisation: t?.utilisation ?? null, software: d.software_load || '', serial: d.serial_number || '',
        configuration: d.ios_config || d.engine_avionics || '', limitations: d.limitations_mel || '', notes: d.notes || '',
        certificate: d.certificate_code || '', certificate_expiry: d.certificate_expiry, certificateStatus: certificate.status, certificateDays: certificate.daysRemaining
      };
    });
    const out = rows.filter((r) => !r.available);
    const limited = rows.filter((r) => r.limitations.trim());
    const certificates = rows.filter((r) => r.certificate_expiry).sort((a, b) => String(a.certificate_expiry).localeCompare(String(b.certificate_expiry)));
    const expiring = certificates.filter((r) => ['EXPIRED', 'EXPIRING_SOON'].includes(r.certificateStatus));
    const kinds = KINDS.filter((k) => rows.some((r) => r.kindCode === k));
    const replaced = aggregateFleetReplacedComponents(devices, components.map((c) => c.get({ plain: true })), entriesBy, ctx.now);
    const urgentWork = [...openWork].sort(work.byUrgency);

    return {
      sections: [
        s.summary([
          [doc.bold(`${rows.length - out.length} of ${plural(rows.length, 'device')}`), ` can be used today${out.length ? `. Not usable: ${joinWords(out.map((r) => `${r.device} (${r.state.toLowerCase()})`))}` : ''}. `,
            `In the period the devices tested for ${fmtHours(testing.total.hours)}.`],
          ctx.can('maintenance') ? `${openWork.length ? `There ${openWork.length === 1 ? 'is' : 'are'} ${plural(openWork.length, 'open work order')} on the devices` : 'There are no open work orders on the devices'}.` : null
        ], [
          ...out.map((r) => ({ text: `${r.device} cannot be used: ${r.state.toLowerCase()}`, level: 'High', section: 'devices' })),
          openWork.some((w) => w.priority === 'CRITICAL') && { text: `${plural(openWork.filter((w) => w.priority === 'CRITICAL').length, 'critical work order')} open`, level: 'High', section: 'findings' },
          limited.length && { text: `${plural(limited.length, 'device works', 'devices work')} with limitations`, level: 'Medium', section: 'limitations' },
          expiring.length && { text: `${plural(expiring.length, 'certificate has', 'certificates have')} expired or will expire within 45 days`, level: 'High', section: 'certificates' }
        ]),
        s.scope(ctx, {
          covers: `This report covers ${plural(rows.length, 'test device')}: ${joinWords(kinds.map((k) => plural(rows.filter((r) => r.kindCode === k).length, label('station', k))))}. The state of the devices is that of ${ctx.printedOn}; hours and utilisation refer to the period.`,
          rules: RULES, compared: Boolean(testing.previous)
        }),
        s.section('devices', 'State of the devices', [
          doc.table([
            { key: 'device', label: 'Device' }, { key: 'kind', label: 'Type' }, { key: 'state', label: 'Today' },
            ...(ctx.can('maintenance') ? [{ key: 'open', label: 'Open work', type: 'number' }] : []),
            { key: 'hours', label: 'Testing (h)', type: 'hours' }, { key: 'utilisation', label: 'Utilisation', type: 'percent' }
          ], rows.map((r) => ({ ...r, state: r.available ? r.state : doc.bold(r.state) })), { compact: false, empty: 'There are no test devices.' }),
          doc.heading('By device type'),
          doc.table([
            { key: 'kind', label: 'Device type' }, { key: 'devices', label: 'Devices', type: 'number' }, { key: 'usable', label: 'Usable today', type: 'number' },
            { key: 'share', label: 'Usable', type: 'percent' }, { key: 'hours', label: 'Testing (h)', type: 'hours' }
          ], kinds.map((k) => {
            const group = rows.filter((r) => r.kindCode === k);
            const usable = group.filter((r) => r.available).length;
            return { kind: label('stations', k), devices: group.length, usable, share: share(usable, group.length), hours: testing.byKind.get(k).hours };
          }))
        ]),
        limited.length ? s.section('limitations', 'Limitations in force', [
          doc.table([{ key: 'device', label: 'Device' }, { key: 'limitations', label: 'Limitation' }], limited)
        ]) : null,
        certificates.length ? s.section('certificates', 'Certificates', [
          doc.table([
            { key: 'device', label: 'Device' }, { key: 'certificate', label: 'Certificate' }, { key: 'certificate_expiry', label: 'Valid until', type: 'date' }, { key: 'certificateDays', label: 'Days left', type: 'number' }
          ], certificates)
        ]) : null,
        s.section('components', 'Replaced components', [
          doc.text('Components replaced on the devices, and how many devices already have the new one.'),
          doc.table([
            { key: 'component', label: 'Component' }, { key: 'devices', label: 'Devices with the new one' }, { key: 'count', label: 'Replacements', type: 'number' },
            { key: 'latest', label: 'Last one', type: 'date' }, { key: 'on', label: 'Replaced on' }
          ], replaced.items.map((i) => ({
            component: i.component_name, devices: `${i.stations_replaced_count} of ${i.total_stations_in_scope}`, count: i.total_replacements,
            latest: i.latest_installed_at, on: i.stations_replaced.map((x) => x.bay_code).join(', ')
          })), { empty: 'No component has been replaced.', limit: 40, compact: false })
        ]),
        ctx.can('maintenance') ? s.findings('Open work orders', 'The most urgent work orders on the devices, with what is known and who is working on them.',
          urgentWork.slice(0, 15).map((w) => work.recordCard(w, ctx.now)), 'There are no open work orders on the devices.') : null
      ].filter(Boolean),
      sheets: [
        { name: 'Devices', columns: [
          { key: 'device', label: 'Device' }, { key: 'name', label: 'Name' }, { key: 'kind', label: 'Type' }, { key: 'state', label: 'State today' },
          { key: 'open', label: 'Open work orders', type: 'number' }, { key: 'hours', label: 'Testing hours', type: 'hours' }, { key: 'utilisation', label: 'Utilisation (%)', type: 'percent' },
          { key: 'serial', label: 'Serial number' }, { key: 'software', label: 'Software' }, { key: 'configuration', label: 'Configuration' },
          { key: 'certificate', label: 'Certificate' }, { key: 'certificate_expiry', label: 'Valid until', type: 'date' }, { key: 'limitations', label: 'Limitations' }, { key: 'notes', label: 'Notes' }
        ], rows },
        { name: 'Replaced components', columns: [
          { key: 'component', label: 'Component' }, { key: 'device', label: 'Device' }, { key: 'installed', label: 'Installed', type: 'date' }, { key: 'days', label: 'Days since', type: 'number' },
          { key: 'power', label: 'Hours powered on', type: 'hours' }, { key: 'testing', label: 'Testing hours', type: 'hours' }, { key: 'count', label: 'Replacements', type: 'number' },
          { key: 'part', label: 'Part number' }, { key: 'serial', label: 'Serial number' }, { key: 'previous', label: 'Previous serial number' }
        ], rows: replaced.items.flatMap((i) => i.stations_replaced.map((x) => ({
          component: i.component_name, device: x.bay_code, installed: ymd(x.installed_at), days: num(x.days_since_install), power: x.power_on_hours, testing: x.testing_hours,
          count: x.replacement_count, part: x.part_number, serial: x.serial_number, previous: x.previous_serial_number
        }))) },
        ...(ctx.can('maintenance') ? [{ name: 'Open work orders', columns: work.SHEET_COLUMNS, rows: urgentWork.map((w) => work.recordRow(w, ctx.now)) }] : [])
      ]
    };
  },
  stateOf,
  isAvailable
};

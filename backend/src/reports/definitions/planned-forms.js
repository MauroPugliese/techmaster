// The two daily forms of planned maintenance: the checklist to fill in by hand before the
// work, and the report with what was done. They keep the German and English wording of the
// company forms.

const doc = require('../document');
const { fmtLongDate, fmtMinutes } = require('../format');
const { loadPlanned } = require('../shared/planned-data');
const s = require('../shared/sections');

const SHUTDOWN = 'Shutdown all systems in Server Room';
const RESTORE = 'Restore all systems in Server Room';
const LOTO = 'Apply Lockout-Tagout Procedure to Server Room Electrical Panels';
const SPECIAL = new Set([SHUTDOWN, RESTORE, LOTO]);

const SIGNATURE = 'Unterschrift – CAE Authorized Technician Signature';

const build = async (ctx, filled) => {
  const day = ctx.period.fromYmd;
  const all = await loadPlanned(day, day, ctx.todayYmd);
  const jobs = all.filter((r) => !SPECIAL.has(r.task));
  const has = (task) => all.some((r) => r.task === task);
  const ends = (task) => all.find((r) => r.task === task)?.time;
  const box = (checked) => [{ check: filled && checked, text: '' }];
  const time = (value) => (filled && value ? { label: 'Zeit – Time', value } : { label: 'Zeit – Time', blank: true });
  const starts = all.map((r) => r.time).filter(Boolean).sort();
  const notes = [...new Set(jobs.map((r) => r.report).filter(Boolean))];

  return {
    subtitle: filled
      ? `Täglicher Wartungsbericht, Nr. ${day.slice(8)}-${day.slice(5, 7)}-${day.slice(0, 4)}, ${fmtLongDate(day)}`
      : `Checkliste Wartung, ${fmtLongDate(day)}`,
    sections: [
      s.section('shutdown', '1. Abschaltung – Shutdown', [
        doc.cards([{
          title: 'To be filled only if a total shutdown is needed',
          rows: [
            [{ label: 'Abschaltung erforderlich? – Mandatory shutdown?', checks: [{ label: 'YES', checked: filled && has(SHUTDOWN) }, { label: 'NO', checked: filled && !has(SHUTDOWN) }] }],
            [{ label: 'LOTO-Verfahren erforderlich? – LOTO procedure applied?', checks: [{ label: 'YES', checked: filled && has(LOTO) }, { label: 'N/A', checked: filled && !has(LOTO) }] }],
            [{ ...time(has(SHUTDOWN) ? ends(SHUTDOWN) || starts[0] : ''), width: 1 }, { label: SIGNATURE, blank: true, width: 2.4 }]
          ]
        }], { numbered: false })
      ]),
      s.section('work', '2. Instandhaltungsart – Maintenance', [
        doc.table([
          { key: 'done', label: 'OK' }, { key: 'system', label: 'System' }, { key: 'task', label: 'Tätigkeitsbeschreibung – Task description' }, { key: 'duration', label: 'Geschätzte Dauer – Estimated duration', align: 'right' }
        ], jobs.map((r) => ({ done: box(r.done), system: r.subsystem || r.system, task: r.optional ? `${r.task} (optional)` : r.task, duration: fmtMinutes(r.minutes) })), {
          compact: false, empty: 'No maintenance is planned for this day.', totals: { system: 'TOTAL', duration: fmtMinutes(jobs.reduce((t, r) => t + r.minutes, 0)) }
        }),
        doc.cards([{
          title: 'Bemerkungen – Comments',
          rows: [
            [{ label: 'Simulator', checks: [{ label: 'Device 1', checked: false }, { label: 'Device 2', checked: false }] }],
            [filled && notes.length ? { value: notes.join(', ') } : { lines: 3 }]
          ]
        }], { numbered: false })
      ]),
      s.section('restart', '3. Wiederinbetriebnahme – Re-entry into service', [
        doc.cards([{ title: 'The systems are back in service', rows: [[{ ...time(has(RESTORE) ? ends(RESTORE) : ''), width: 1 }, { label: SIGNATURE, blank: true, width: 2.4 }]] }], { numbered: false })
      ])
    ]
  };
};

const form = (id, title, description, filled) => ({
  id, title, description, group: 'Maintenance', sections: ['maintenance'], period: 'day', cover: false, formats: ['pdf', 'docx'], build: (ctx) => build(ctx, filled)
});

module.exports = [
  form('planned-checklist', 'Planned Maintenance Daily Checklist', 'The checklist of one day, to print and fill in by hand.', false),
  form('planned-report', 'Planned Maintenance Daily Report', 'What was done in one day of planned maintenance, ready to sign.', true)
];

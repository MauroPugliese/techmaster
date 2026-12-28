// Equipment of the centre: what there is, where it is, and what needs attention.

const { Op } = require('sequelize');
const doc = require('../document');
const { joinWords, label, personName, plural, ymd } = require('../format');
const { Asset, AssetCategory, User } = require('../../models');
const { addDays, parseDay } = require('../period');
const work = require('../shared/maintenance-data');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const SOON_DAYS = 90;

module.exports = {
  id: 'assets',
  title: 'Equipment Report',
  description: 'Equipment by category, warranties about to end and open work orders.',
  group: 'Maintenance',
  sections: ['maintenance'],
  filters: async () => [
    filters.select('category_id', 'Category', (await AssetCategory.findAll({ order: [['name', 'ASC']] })).map((c) => ({ value: String(c.id), label: c.name }))),
    filters.codes('status', 'Status', 'assetStatus'),
    filters.search()
  ],

  async build(ctx) {
    const { filters: f } = ctx;
    const where = {};
    if (f.category_id) where.category_id = Number(f.category_id);
    if (f.status) where.status = f.status;
    if (f.search) where[Op.or] = ['name', 'serial_number', 'model', 'manufacturer', 'location'].map((key) => ({ [key]: filters.like(f.search) }));
    const assets = await Asset.findAll({
      where,
      include: [{ model: AssetCategory, as: 'category', attributes: ['id', 'name'], required: false }, { model: User, as: 'assignedUser', attributes: ['first_name', 'last_name'], required: false }],
      order: [['name', 'ASC']]
    });
    const open = assets.length ? (await work.loadRecords({ asset_id: { [Op.in]: assets.map((a) => a.id) }, status: { [Op.in]: work.OPEN } })).sort(work.byUrgency) : [];
    const soon = ymd(addDays(parseDay(ctx.todayYmd), SOON_DAYS));
    const rows = assets.map((a) => {
      const until = ymd(a.warranty_expiry);
      const inUse = !['RETIRED', 'LOST'].includes(a.status);
      return {
        name: a.name, category: a.category?.name || 'No category', serial: a.serial_number || '', model: a.model || '', manufacturer: a.manufacturer || '', location: a.location || '', status: label('assetStatus', a.status), statusCode: a.status,
        purchased: a.purchase_date, warranty: until, warrantyState: !until ? '' : until < ctx.todayYmd ? 'Ended' : until <= soon ? 'Ending soon' : 'Valid', inUse,
        assigned: personName(a.assignedUser), open: open.filter((w) => Number(w.asset_id) === Number(a.id)).length, notes: a.notes || ''
      };
    });
    const ending = rows.filter((r) => r.inUse && r.warrantyState === 'Ending soon');
    const ended = rows.filter((r) => r.inUse && r.warrantyState === 'Ended');
    const stopped = rows.filter((r) => r.statusCode === 'UNDER_MAINTENANCE');
    const lost = rows.filter((r) => r.statusCode === 'LOST');
    const categories = [...new Set(rows.map((r) => r.category))].sort().map((name) => {
      const list = rows.filter((r) => r.category === name);
      return { name, total: list.length, active: list.filter((r) => r.statusCode === 'ACTIVE').length, stopped: list.filter((r) => r.statusCode === 'UNDER_MAINTENANCE').length, open: list.reduce((t, r) => t + r.open, 0) };
    });

    return {
      sections: [
        s.summary([
          rows.length
            ? [doc.bold(plural(rows.length, 'piece', 'pieces')), ` of equipment, ${rows.filter((r) => r.statusCode === 'ACTIVE').length} of them active. ${stopped.length ? `Under maintenance: ${joinWords(stopped.slice(0, 5).map((r) => r.name))}.` : ''}`]
            : 'No equipment matches the chosen filters.'
        ], [
          open.length && { text: `${plural(open.length, 'open work order')} on the equipment`, level: open.some((w) => ['HIGH', 'CRITICAL'].includes(w.priority)) ? 'High' : 'Medium', section: 'findings' },
          lost.length && { text: `${plural(lost.length, 'piece is', 'pieces are')} marked as lost`, level: 'High', section: 'appendix' },
          ending.length && { text: `${plural(ending.length, 'warranty ends', 'warranties end')} within ${SOON_DAYS} days`, level: 'Medium', section: 'warranty' },
          ended.length && { text: `${plural(ended.length, 'piece is', 'pieces are')} out of warranty`, level: 'Low', section: 'warranty' }
        ]),
        s.scope(ctx, { covers: `This report covers ${plural(rows.length, 'piece', 'pieces')} of equipment. Test devices have their own report.` }),
        s.section('categories', 'Equipment by category', [
          doc.table([
            { key: 'name', label: 'Category' }, { key: 'total', label: 'Pieces', type: 'number' }, { key: 'active', label: 'Active', type: 'number' }, { key: 'stopped', label: 'Under maintenance', type: 'number' }, { key: 'open', label: 'Open work orders', type: 'number' }
          ], categories, { empty: 'No equipment.', totals: { name: 'Total', total: rows.length, active: categories.reduce((t, c) => t + c.active, 0), stopped: stopped.length, open: open.length } })
        ]),
        s.section('warranty', 'Warranties', [
          doc.table([
            { key: 'warranty', label: 'Valid until', type: 'date' }, { key: 'name', label: 'Equipment' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'state', label: 'Warranty' }
          ], rows.filter((r) => r.inUse && r.warranty).sort((a, b) => a.warranty.localeCompare(b.warranty)).map((r) => ({ ...r, state: r.warrantyState === 'Valid' ? r.warrantyState : doc.bold(r.warrantyState) })), { limit: 40, empty: 'No warranty is recorded.' })
        ]),
        s.findings('Open work orders', null, open.slice(0, 20).map((w) => work.recordCard(w, ctx.now)), 'There are no open work orders on the equipment.'),
        s.appendix('All equipment', [
          { key: 'name', label: 'Equipment' }, { key: 'category', label: 'Category' }, { key: 'serial', label: 'Serial number' }, { key: 'location', label: 'Location' }, { key: 'status', label: 'Status' }, { key: 'purchased', label: 'Purchased', type: 'date' }
        ], rows, { empty: 'No equipment.' })
      ],
      sheets: [
        { name: 'Equipment', columns: [
          { key: 'name', label: 'Equipment' }, { key: 'category', label: 'Category' }, { key: 'serial', label: 'Serial number' }, { key: 'model', label: 'Model' }, { key: 'manufacturer', label: 'Manufacturer' }, { key: 'location', label: 'Location' },
          { key: 'status', label: 'Status' }, { key: 'purchased', label: 'Purchased', type: 'date' }, { key: 'warranty', label: 'Warranty until', type: 'date' }, { key: 'assigned', label: 'Assigned to' }, { key: 'open', label: 'Open work orders', type: 'number' }, { key: 'notes', label: 'Notes' }
        ], rows },
        ...(open.length ? [{ name: 'Open work orders', columns: work.SHEET_COLUMNS, rows: open.map((w) => work.recordRow(w, ctx.now)) }] : [])
      ]
    };
  }
};

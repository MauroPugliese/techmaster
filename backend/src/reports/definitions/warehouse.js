// The warehouse: what to buy, what is out for repair, what the stock is worth and what moved.

const { Op } = require('sequelize');
const doc = require('../document');
const { fmtDate, fmtMoney, joinWords, plural, share, ymd } = require('../format');
const { ItemCategory, WarehouseLocation } = require('../../models');
const { LEVELS, issued, loadMovements, loadStock } = require('../shared/stock-data');
const filters = require('../shared/filters');
const s = require('../shared/sections');

const STOCK_COLUMNS = [
  { key: 'sku', label: 'Code' }, { key: 'name', label: 'Part' }, { key: 'location_code', label: 'Location' }, { key: 'quantity', label: 'In stock', type: 'number' },
  { key: 'threshold', label: 'Order at', type: 'number' }, { key: 'status', label: 'Stock level' }, { key: 'value', label: 'Value', type: 'money', decimals: 0 }
];

const MOVEMENT_COLUMNS = [
  { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Movement' }, { key: 'part', label: 'Part' }, { key: 'quantity', label: 'Quantity', type: 'number' },
  { key: 'device', label: 'Device' }, { key: 'person', label: 'By' }, { key: 'reason', label: 'Reason' }
];

const total = (rows, key) => rows.reduce((sum, r) => sum + (Number(r[key]) || 0), 0);
const options = async (model) => (await model.findAll({ order: [['name', 'ASC']] })).map((r) => ({ value: String(r.id), label: r.name }));

module.exports = {
  id: 'warehouse',
  title: 'Warehouse Report',
  description: 'Parts to order, units out for repair, value of the stock and movements.',
  group: 'Resources',
  sections: ['warehouse'],
  period: 'month',
  filters: async () => [
    filters.select('category_id', 'Category', await options(ItemCategory)),
    filters.select('location_id', 'Location', await options(WarehouseLocation)),
    filters.select('stock_status', 'Stock level', Object.entries(LEVELS).map(([value, label]) => ({ value, label }))),
    filters.codes('part_classification', 'Kind of part', 'partKind'),
    filters.extra(filters.codes('subsystem_code', 'Component', 'component')),
    filters.extra(filters.codes('lru_status', 'Condition', 'unitStatus')),
    filters.select('aog_critical', 'Critical parts', [{ value: 'true', label: 'Only critical parts' }]),
    filters.search()
  ],

  async build(ctx) {
    const { filters: f, period } = ctx;
    const where = {};
    if (f.category_id) where.category_id = Number(f.category_id);
    if (f.location_id) where.location_id = Number(f.location_id);
    if (f.part_classification) where.part_classification = f.part_classification;
    if (f.subsystem_code) where.subsystem_code = f.subsystem_code;
    if (f.lru_status) where.lru_status = f.lru_status;
    if (f.aog_critical) where.aog_critical = true;
    if (f.search) where[Op.or] = ['name', 'sku', 'part_number', 'serial_number', 'supplier', 'rma_reference'].map((key) => ({ [key]: filters.like(f.search) }));
    const stock = (await loadStock(where)).filter((i) => !f.stock_status || i.level === f.stock_status);
    const ids = Object.keys(f).length ? stock.map((i) => i.id) : null;
    const [movements, before] = await Promise.all([loadMovements(period, ids), period.previous ? loadMovements(period.previous, ids) : []]);

    const out = stock.filter((i) => i.level === 'out');
    const low = stock.filter((i) => i.level === 'low');
    const reorder = [...out, ...low].sort((a, b) => Number(b.critical) - Number(a.critical) || a.quantity - b.quantity || a.name.localeCompare(b.name));
    const toOrder = reorder.filter((i) => i.to_order > 0);
    const critical = reorder.filter((i) => i.critical);
    const repair = stock.filter((i) => ['UNSERVICEABLE', 'IN_REPAIR_RMA', 'QUARANTINE'].includes(i.unitCode) || i.broken > 0);
    const lateDeliveries = stock.filter((i) => i.on_order > 0 && i.expected && ymd(i.expected) < ctx.todayYmd);
    const used = issued(movements);
    const usedBefore = before.length ? issued(before) : null;
    const received = movements.filter((m) => m.typeCode === 'IN');

    const categories = [...new Set(stock.map((i) => i.category))].map((name) => {
      const list = stock.filter((i) => i.category === name);
      return { name, parts: list.length, pieces: total(list, 'quantity'), value: total(list, 'value'), order: list.filter((i) => ['out', 'low'].includes(i.level)).length };
    }).sort((a, b) => b.value - a.value);
    const value = total(stock, 'value');

    const consumption = [...new Set(used.map((m) => m.item_id))].map((id) => {
      const list = used.filter((m) => m.item_id === id);
      return { part: list[0].part, sku: list[0].sku, quantity: total(list, 'quantity'), cost: total(list, 'cost'), devices: [...new Set(list.map((m) => m.device).filter(Boolean))].sort().join(', ') };
    }).sort((a, b) => b.quantity - a.quantity || b.cost - a.cost);

    return {
      sections: [
        s.summary([
          stock.length
            ? [doc.bold(reorder.length ? `${plural(reorder.length, 'part is', 'parts are')} at or below the order level` : 'Every part is above its order level'),
              reorder.length ? `, ${out.length} of them out of stock. ` : '. ', toOrder.length ? `Bringing the stock back to normal costs about ${fmtMoney(total(toOrder, 'order_cost'), 0)}.` : 'Nothing needs to be ordered.']
            : 'No parts match the chosen filters.',
          stock.length ? `The stock is worth ${fmtMoney(value, 0)}. ${used.length ? `In the period ${plural(total(used, 'quantity'), 'piece was', 'pieces were')} issued${consumption[0] ? `, mostly ${consumption[0].part}` : ''}.` : 'No part was issued in the period.'}` : null
        ], [
          critical.length && { text: `${plural(critical.length, 'critical part is', 'critical parts are')} at or below the order level`, level: 'High', section: 'findings' },
          out.length && { text: `${plural(out.length, 'part is', 'parts are')} out of stock: ${joinWords(out.slice(0, 3).map((i) => i.sku))}${out.length > 3 ? ' and others' : ''}`, level: 'High', section: 'order' },
          lateDeliveries.length && { text: `${plural(lateDeliveries.length, 'delivery is', 'deliveries are')} late`, level: 'Medium', section: 'order' },
          repair.length && { text: `${plural(repair.length, 'part has', 'parts have')} units that cannot be used or are in repair`, level: 'Medium', section: 'repair' }
        ]),
        s.scope(ctx, {
          covers: `This report covers ${plural(stock.length, 'part')} in the warehouse. The stock is that of ${ctx.printedOn}; movements refer to the period.`,
          rules: [
            'A part is low when its quantity is at or below the order level, which is the higher of the minimum stock and the reorder point.',
            'The quantity to order brings the part to its maximum stock, after the pieces already on order.',
            'A critical part is one that keeps a device down when it is missing.'
          ],
          compared: Boolean(usedBefore)
        }),
        s.keyFigures(ctx, [
          s.figure('Different parts', 'number', stock.length),
          s.figure('Pieces in stock', 'number', total(stock, 'quantity')),
          s.figure('Value of the stock', 'money', value),
          s.figure('Parts to order', 'number', toOrder.length),
          s.figure('Pieces already on order', 'number', total(stock, 'on_order')),
          s.figure('Pieces issued in the period', 'number', total(used, 'quantity'), usedBefore ? total(usedBefore, 'quantity') : undefined),
          s.figure('Pieces received in the period', 'number', total(received, 'quantity'), usedBefore ? total(before.filter((m) => m.typeCode === 'IN'), 'quantity') : undefined)
        ]),
        s.section('order', 'Parts to order', [
          doc.table([
            { key: 'sku', label: 'Code' }, { key: 'name', label: 'Part' }, { key: 'quantity', label: 'In stock', type: 'number' }, { key: 'threshold', label: 'Order at', type: 'number' },
            { key: 'on_order', label: 'On order', type: 'number' }, { key: 'expected', label: 'Expected', type: 'date' }, { key: 'to_order', label: 'To order', type: 'number' }, { key: 'order_cost', label: 'Cost', type: 'money', decimals: 0 }
          ], reorder.map((i) => ({ ...i, name: i.critical ? [doc.bold('Critical: '), i.name] : i.name, expected: i.on_order > 0 ? i.expected : null })), {
            empty: 'Every part is above its order level.', limit: 60, totals: { sku: 'Total', to_order: total(reorder, 'to_order'), order_cost: total(reorder, 'order_cost') }
          })
        ]),
        s.section('repair', 'Units in repair or not usable', [
          doc.table([
            { key: 'name', label: 'Part' }, { key: 'serial', label: 'Serial number' }, { key: 'state', label: 'State' }, { key: 'broken', label: 'Not usable', type: 'number' }, { key: 'rma', label: 'Repair reference' }, { key: 'expected', label: 'Expected', type: 'date' }
          ], repair.map((i) => ({ ...i, state: i.unit_state })), { empty: 'No unit is in repair.' })
        ]),
        s.section('value', 'Value of the stock', [
          categories.length > 1 ? doc.chart('Value by category (EUR)', categories.slice(0, 8).map((c) => c.name), [{ name: 'Value', values: categories.slice(0, 8).map((c) => c.value) }]) : null,
          doc.table([
            { key: 'name', label: 'Category' }, { key: 'parts', label: 'Parts', type: 'number' }, { key: 'pieces', label: 'Pieces', type: 'number' }, { key: 'order', label: 'At or below order level', type: 'number' },
            { key: 'value', label: 'Value', type: 'money', decimals: 0 }, { key: 'share', label: 'Share', type: 'percent' }
          ], categories.map((c) => ({ ...c, share: share(c.value, value) })), { compact: false, empty: 'No parts.', totals: { name: 'Total', parts: stock.length, pieces: total(stock, 'quantity'), order: reorder.length, value } })
        ]),
        s.section('movements', 'Movements in the period', [
          doc.heading('Parts used most'),
          doc.table([
            { key: 'part', label: 'Part' }, { key: 'quantity', label: 'Issued', type: 'number' }, { key: 'devices', label: 'For devices' }, { key: 'cost', label: 'Value', type: 'money', decimals: 0 }
          ], consumption, { limit: 15, moreIn: 'The Excel export has every movement.', empty: 'No part was issued in the period.' }),
          doc.heading('Latest movements'),
          doc.table(MOVEMENT_COLUMNS, movements, { limit: 40, moreIn: 'The Excel export has the full list.', empty: 'There were no movements in the period.' })
        ]),
        s.findings('Detailed findings', critical.length ? 'Critical parts at or below their order level. Without them a fault can keep a device down.' : null, critical.slice(0, 15).map((i) => ({
          title: `${i.sku} – ${i.name}`,
          tag: i.status,
          rows: [
            [{ label: 'In stock', value: `${i.quantity} (order at ${i.threshold})` }, { label: 'Category', value: i.category }],
            [{ label: 'On order', value: i.on_order ? `${i.on_order}, expected ${i.expected ? fmtDate(i.expected) : 'without a date'}` : 'Nothing on order' }, { label: 'Still to order', value: i.to_order ? `${i.to_order}, about ${fmtMoney(i.order_cost, 0)}` : 'Nothing' }],
            [{ label: 'Supplier', value: i.supplier }, { label: 'Location', value: i.location }]
          ]
        })), 'Every critical part is above its order level.'),
        s.appendix('Stock', STOCK_COLUMNS, stock, { empty: 'No parts.' })
      ],
      sheets: [
        { name: 'Stock', columns: [
          { key: 'sku', label: 'Code' }, { key: 'name', label: 'Part' }, { key: 'part_number', label: 'Part number' }, { key: 'serial', label: 'Serial number' }, { key: 'category', label: 'Category' },
          { key: 'location', label: 'Location' }, { key: 'kind', label: 'Kind' }, { key: 'critical', label: 'Critical', type: 'boolean' }, { key: 'quantity', label: 'In stock', type: 'number' }, { key: 'unit', label: 'Unit' },
          { key: 'min', label: 'Minimum', type: 'number' }, { key: 'threshold', label: 'Order at', type: 'number' }, { key: 'max', label: 'Maximum', type: 'number' }, { key: 'status', label: 'Stock level' },
          { key: 'on_order', label: 'On order', type: 'number' }, { key: 'expected', label: 'Expected', type: 'date' }, { key: 'to_order', label: 'To order', type: 'number' }, { key: 'broken', label: 'Not usable', type: 'number' },
          { key: 'unit_state', label: 'State' }, { key: 'device', label: 'Installed on' }, { key: 'rma', label: 'Repair reference' }, { key: 'supplier', label: 'Supplier' },
          { key: 'unit_cost', label: 'Unit cost (EUR)', type: 'money' }, { key: 'value', label: 'Value (EUR)', type: 'money' }
        ], rows: stock },
        { name: 'Movements', columns: [
          { key: 'date', label: 'Date', type: 'datetime' }, { key: 'type', label: 'Movement' }, { key: 'sku', label: 'Code' }, { key: 'part', label: 'Part' }, { key: 'quantity', label: 'Quantity', type: 'number' },
          { key: 'before', label: 'Stock before', type: 'number' }, { key: 'after', label: 'Stock after', type: 'number' }, { key: 'device', label: 'Device' }, { key: 'work_order', label: 'Work order' },
          { key: 'person', label: 'By' }, { key: 'reference', label: 'Reference' }, { key: 'reason', label: 'Reason' }, { key: 'destination', label: 'Destination' }
        ], rows: movements }
      ]
    };
  },
  options
};

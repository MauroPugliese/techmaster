// =============================================================================
// reports/shared/stock-data.js — Parts in the warehouse and their movements
// =============================================================================

const { InventoryItem, ItemCategory, Simulator, StockMovement, User, WarehouseLocation } = require('../../models');
const { computeReorderMetrics, computeStockStatus } = require('../../services/warehouse-helpers.service');
const { instants } = require('../period');
const { label, num, personName } = require('../format');
const { Op } = require('sequelize');

/** Stock levels as the Warehouse page shows them. */
const LEVELS = { out: 'Out of stock', low: 'Low', healthy: 'OK', overstock: 'More than needed' };

const loadStock = async (where = {}) => {
  const items = await InventoryItem.findAll({
    where: { is_active: true, ...where },
    include: [
      { model: ItemCategory, as: 'category', attributes: ['id', 'name'] },
      { model: WarehouseLocation, as: 'location', attributes: ['id', 'code', 'name'], required: false },
      { model: Simulator, as: 'installedSimulator', attributes: ['id', 'bay_code'], required: false }
    ],
    order: [['name', 'ASC'], ['id', 'ASC']]
  });
  return items.map(stockRow);
};

const stockRow = (item) => {
  const level = computeStockStatus(item);
  const order = computeReorderMetrics(item);
  const quantity = num(item.quantity) || 0;
  const onOrder = num(item.on_order_qty) || 0;
  const missing = ['out', 'low'].includes(level) ? Math.max(0, order.deficit - onOrder) : 0;
  return {
    id: Number(item.id), sku: item.sku, name: item.name, part_number: item.part_number || '', serial: item.serial_number || '',
    category: item.category?.name || 'No category', location: item.location ? `${item.location.code} – ${item.location.name}` : '', location_code: item.location?.code || '',
    kind: label('partKind', item.part_classification), kindCode: item.part_classification, component: label('component', item.subsystem_code), critical: Boolean(item.aog_critical),
    unit: item.unit || '', quantity, threshold: order.threshold, min: num(item.min_stock), max: num(item.max_stock), level, status: LEVELS[level],
    on_order: onOrder, expected: item.expected_delivery_date, to_order: missing, order_cost: missing * (num(item.unit_cost) || 0),
    unit_cost: num(item.unit_cost), value: quantity * (num(item.unit_cost) || 0), currency: item.currency || 'EUR', supplier: item.supplier || '',
    unit_state: label('unitStatus', item.lru_status), unitCode: item.lru_status, device: item.installedSimulator?.bay_code || '', rma: item.rma_reference || '', broken: num(item.unserviceable_qty) || 0
  };
};

const movementWhere = (period) => {
  const { from, to } = instants(period);
  return from || to ? { movement_date: { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) } } : {};
};

const loadMovements = async (period, itemIds = null) => {
  const movements = await StockMovement.findAll({
    where: { ...movementWhere(period), ...(itemIds ? { item_id: { [Op.in]: itemIds } } : {}) },
    include: [
      { model: InventoryItem, as: 'item', attributes: ['id', 'sku', 'name', 'unit_cost'], paranoid: false },
      { model: Simulator, as: 'simulator', attributes: ['id', 'bay_code'], required: false },
      { model: User, as: 'user', attributes: ['first_name', 'last_name'], required: false }
    ],
    order: [['movement_date', 'DESC'], ['id', 'DESC']],
    limit: 10000
  });
  return movements.map((m) => ({
    date: m.movement_date, type: label('movement', m.type), typeCode: m.type, item_id: Number(m.item_id), sku: m.item?.sku || '', part: m.item?.name || '',
    quantity: num(m.quantity) || 0, before: num(m.quantity_before), after: num(m.quantity_after), device: m.simulator?.bay_code || '',
    work_order: m.maintenance_record_id ? `WO-${m.maintenance_record_id}` : '', person: personName(m.user), reference: m.reference || '', reason: m.reason || '',
    destination: m.destination || '', cost: (num(m.quantity) || 0) * (num(m.item?.unit_cost) || 0)
  }));
};

const issued = (movements) => movements.filter((m) => m.typeCode === 'OUT');

module.exports = { LEVELS, loadStock, loadMovements, issued };

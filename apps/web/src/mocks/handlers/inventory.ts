// Handlers do inventário de cartões físicos (T-BE-26) e das atribuições que a organização vê.
// Espelha as regras do backend, incluindo a atribuição única — que ali é garantida por índice único parcial.
import type { HttpHandler } from 'msw';
import {
  cardLotCreateRequestSchema,
  cardUnitAssignRequestSchema,
  cardUnitReleaseRequestSchema,
  cardUnitsAddRequestSchema,
  type CardAssignment,
  type CardLot,
  type CardLotDetail,
  type CardUnit,
} from '@nfc-business/shared/schemas';
import { nextId, type DbCardAssignment, type DbCardLot, type DbCardUnit, type MockDb } from '../db';
import { isoNow, recordAudit } from '../domain';
import { fail, json, readBody, requireCompany, requirePermission, route } from './http';

export function activeAssignment(db: MockDb, unitId: string): DbCardAssignment | undefined {
  return db.cardAssignments.find((entry) => entry.unitId === unitId && entry.releasedAt === null);
}

function toUnit(db: MockDb, unit: DbCardUnit): CardUnit {
  const active = activeAssignment(db, unit.id);
  const company = active ? db.companies.find((candidate) => candidate.id === active.companyId) : undefined;
  return {
    id: unit.id,
    serial: unit.serial,
    status: unit.status,
    notes: unit.notes,
    companyId: active?.companyId ?? null,
    companyName: company?.name ?? null,
    createdAt: unit.createdAt,
  };
}

function toLot(db: MockDb, lot: DbCardLot): CardLot {
  const units = db.cardUnits.filter((unit) => unit.lotId === lot.id);
  return {
    id: lot.id,
    reference: lot.reference,
    supplier: lot.supplier,
    chipModel: lot.chipModel,
    receivedAt: lot.receivedAt,
    notes: lot.notes,
    unitsTotal: units.length,
    unitsInStock: units.filter((unit) => unit.status === 'stock').length,
    unitsAssigned: units.filter((unit) => unit.status === 'assigned').length,
    createdAt: lot.createdAt,
  };
}

function toLotDetail(db: MockDb, lot: DbCardLot): CardLotDetail {
  const units = db.cardUnits
    .filter((unit) => unit.lotId === lot.id)
    .sort((a, b) => a.serial.localeCompare(b.serial, 'pt'));
  return { ...toLot(db, lot), units: units.map((unit) => toUnit(db, unit)) };
}

export function toAssignment(db: MockDb, assignment: DbCardAssignment): CardAssignment {
  const card = assignment.cardId ? db.cards.find((candidate) => candidate.id === assignment.cardId) : undefined;
  return {
    id: assignment.id,
    serial: assignment.serial,
    lotReference: assignment.lotReference,
    cardId: assignment.cardId,
    cardLabel: card?.label ?? null,
    assignedAt: assignment.assignedAt,
    releasedAt: assignment.releasedAt,
    note: assignment.note,
  };
}

function lotOr404(db: MockDb, id: string): DbCardLot {
  return db.cardLots.find((lot) => lot.id === id) ?? fail(404, 'not_found');
}

function unitOr404(db: MockDb, id: string): DbCardUnit {
  return db.cardUnits.find((unit) => unit.id === id) ?? fail(404, 'not_found');
}

/** Séries repetidas dentro do lote são ignoradas, como no backend (`on conflict do nothing`). */
function addUnits(db: MockDb, lotId: string, serials: readonly string[]): void {
  for (const serial of serials) {
    const existing = db.cardUnits.some((unit) => unit.lotId === lotId && unit.serial === serial);
    if (existing) continue;
    db.cardUnits.push({
      id: nextId('u'),
      lotId,
      serial,
      status: 'stock',
      notes: null,
      createdAt: isoNow(),
    });
  }
}

export const inventoryHandlers: HttpHandler[] = [
  route('get', '/api/card-lots', ({ db }) => {
    requirePermission(db, 'inventory.manage');
    const items = [...db.cardLots]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((lot) => toLot(db, lot));
    return json({ items });
  }),

  route('post', '/api/card-lots', async ({ db, request }) => {
    const actor = requirePermission(db, 'inventory.manage');
    const body = await readBody(request, cardLotCreateRequestSchema);
    if (db.cardLots.some((lot) => lot.reference === body.reference)) fail(409, 'lot_reference_taken');
    const lot: DbCardLot = {
      id: nextId('lot'),
      reference: body.reference,
      supplier: body.supplier,
      chipModel: body.chipModel,
      receivedAt: body.receivedAt ?? null,
      notes: body.notes ?? null,
      createdAt: isoNow(),
    };
    db.cardLots.push(lot);
    if (body.serials) addUnits(db, lot.id, body.serials);
    recordAudit(db, actor, 'inventory.lot_created', lot.reference, null);
    return json(toLotDetail(db, lot), 201);
  }),

  route('get', '/api/card-lots/:id', ({ db, param }) => {
    requirePermission(db, 'inventory.manage');
    return json(toLotDetail(db, lotOr404(db, param('id'))));
  }),

  route('post', '/api/card-lots/:id/units', async ({ db, request, param }) => {
    const actor = requirePermission(db, 'inventory.manage');
    const lot = lotOr404(db, param('id'));
    const body = await readBody(request, cardUnitsAddRequestSchema);
    addUnits(db, lot.id, body.serials);
    recordAudit(db, actor, 'inventory.units_added', lot.reference, null);
    return json(toLotDetail(db, lot));
  }),

  route('post', '/api/card-units/:id/assign', async ({ db, request, param }) => {
    const actor = requirePermission(db, 'inventory.manage');
    const unit = unitOr404(db, param('id'));
    const body = await readBody(request, cardUnitAssignRequestSchema);
    const company = db.companies.find((candidate) => candidate.id === body.companyId) ?? fail(404, 'not_found');
    // Só se vende o que está no armazém; e a atribuição única é verificada aqui como lá é pelo índice.
    if (unit.status !== 'stock' && unit.status !== 'returned') fail(409, 'unit_not_available');
    if (activeAssignment(db, unit.id)) fail(409, 'unit_not_available');
    const lot = lotOr404(db, unit.lotId);
    db.cardAssignments.push({
      id: nextId('as'),
      unitId: unit.id,
      companyId: company.id,
      cardId: null,
      serial: unit.serial,
      lotReference: lot.reference,
      assignedAt: isoNow(),
      releasedAt: null,
      note: body.note ?? null,
    });
    unit.status = 'assigned';
    recordAudit(db, actor, 'inventory.unit_assigned', unit.serial, company.id);
    return json(toUnit(db, unit));
  }),

  route('post', '/api/card-units/:id/release', async ({ db, request, param }) => {
    const actor = requirePermission(db, 'inventory.manage');
    const unit = unitOr404(db, param('id'));
    const body = await readBody(request, cardUnitReleaseRequestSchema);
    const active = activeAssignment(db, unit.id) ?? fail(409, 'unit_not_assigned');
    active.releasedAt = isoNow();
    if (body.note !== undefined) active.note = body.note;
    unit.status = body.status;
    recordAudit(db, actor, 'inventory.unit_released', unit.serial, active.companyId);
    return json(toUnit(db, unit));
  }),

  // O que a organização vê do inventário: as unidades que lhe pertencem.
  route('get', '/api/card-assignments', ({ db }) => {
    const user = requirePermission(db, 'cards.view');
    const companyId = requireCompany(user);
    const items = db.cardAssignments
      .filter((entry) => entry.companyId === companyId)
      .sort((a, b) => {
        if ((a.releasedAt === null) !== (b.releasedAt === null)) return a.releasedAt === null ? -1 : 1;
        return b.assignedAt.localeCompare(a.assignedAt);
      })
      .map((entry) => toAssignment(db, entry));
    return json({ items });
  }),
];

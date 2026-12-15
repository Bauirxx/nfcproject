// Conversores do inventário (T-BE-26). O que se fixa aqui é o que sai da base de dados para o contrato: a
// data de receção como data civil, o estado dentro da lista fechada, e nada de colunas internas.
import { describe, expect, it } from 'vitest';
import { toAssignment } from '../cards/cards.controller';
import { toLot, toUnit, type LotRow, type UnitRow } from './inventory.controller';

const lotRow: LotRow = {
  id: 'lot_1',
  reference: 'L-2026-001',
  supplier: 'Chips Lda',
  chip_model: 'NTAG215',
  received_at: new Date('2026-03-04T22:30:00.000Z'),
  notes: null,
  units_total: 3,
  units_in_stock: 2,
  units_assigned: 1,
  created_at: new Date('2026-03-05T08:00:00.000Z'),
};

const unitRow: UnitRow = {
  id: 'u_1',
  serial: 'S-0001',
  status: 'assigned',
  notes: null,
  created_at: new Date('2026-03-05T08:00:00.000Z'),
  company_id: 'co_1',
  company_name: 'Acme',
};

describe('toLot', () => {
  it('devolve a data de receção como data civil, sem hora nem fuso', () => {
    expect(toLot(lotRow).receivedAt).toBe('2026-03-04');
  });

  it('um lote sem data de receção não inventa nenhuma', () => {
    expect(toLot({ ...lotRow, received_at: null }).receivedAt).toBeNull();
  });

  it('não devolve colunas internas do registo', () => {
    expect(Object.keys(toLot(lotRow)).sort()).toEqual(
      ['chipModel', 'createdAt', 'id', 'notes', 'receivedAt', 'reference', 'supplier', 'unitsAssigned', 'unitsInStock', 'unitsTotal'].sort(),
    );
  });
});

describe('toUnit', () => {
  it('mostra a organização da atribuição aberta', () => {
    expect(toUnit(unitRow)).toMatchObject({ status: 'assigned', companyId: 'co_1', companyName: 'Acme' });
  });

  it('uma unidade em armazém não tem dono', () => {
    expect(toUnit({ ...unitRow, status: 'stock', company_id: null, company_name: null })).toMatchObject({
      companyId: null,
      companyName: null,
    });
  });

  it('um estado fora da lista fechada lê-se como stock, não propaga para o contrato', () => {
    expect(toUnit({ ...unitRow, status: 'inventado' }).status).toBe('stock');
  });
});

describe('toAssignment', () => {
  const row = {
    id: 'as_1',
    serial: 'S-0001',
    lot_reference: 'L-2026-001',
    card_id: 'c_1',
    card_label: 'Paula · principal',
    assigned_at: new Date('2026-03-06T10:00:00.000Z'),
    released_at: null,
    note: null,
  };

  it('é o que o cliente pode ver: série e lote, sem ids do inventário da plataforma', () => {
    expect(Object.keys(toAssignment(row)).sort()).toEqual(
      ['assignedAt', 'cardId', 'cardLabel', 'id', 'lotReference', 'note', 'releasedAt', 'serial'].sort(),
    );
  });

  it('uma atribuição aberta não tem data de fecho', () => {
    expect(toAssignment(row).releasedAt).toBeNull();
    expect(toAssignment({ ...row, released_at: new Date('2026-04-01T00:00:00.000Z') }).releasedAt).toBe(
      '2026-04-01T00:00:00.000Z',
    );
  });

  it('uma unidade ainda não ligada a nenhum cartão diz isso', () => {
    expect(toAssignment({ ...row, card_id: null, card_label: null })).toMatchObject({ cardId: null, cardLabel: null });
  });
});

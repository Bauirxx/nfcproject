// Inventário de cartões físicos na API simulada (T-BE-26, ADR-0035). O que se testa aqui são as regras que o
// backend garante por permissão, estado e índice único parcial — a simulação tem de recusar o mesmo.
import type {
  CardAssignment,
  CardAssignmentList,
  CardLotDetail,
  CardLotList,
  CardPassport,
  CardUnit,
} from '@nfc-business/shared/schemas';
import { describe, expect, it } from 'vitest';
import { getDb } from '../db';
import { cardHandlers } from './cards';
import { inventoryHandlers } from './inventory';
import { api, errorCode, readJson, signIn, useMockServer } from './testing';

useMockServer([...inventoryHandlers, ...cardHandlers]);

async function createLot(serials: readonly string[] = ['S-1', 'S-2']): Promise<CardLotDetail> {
  const response = await api('POST', '/api/card-lots', {
    reference: `L-${Math.random().toString(36).slice(2, 8)}`,
    supplier: 'Fornecedor Teste',
    chipModel: 'NTAG215',
    serials: [...serials],
  });
  expect(response.status).toBe(201);
  return readJson<CardLotDetail>(response);
}

describe('permissões do inventário', () => {
  it('os lotes são só da plataforma: sem sessão 401, com sessão de cliente 403', async () => {
    expect((await api('GET', '/api/card-lots')).status).toBe(401);
    for (const userId of ['u_ana', 'u_edu', 'u_paula']) {
      signIn(userId);
      const response = await api('GET', '/api/card-lots');
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('forbidden');
    }
  });

  it('o operador da plataforma vê os lotes', async () => {
    signIn('u_marta');
    const response = await api('GET', '/api/card-lots');
    expect(response.status).toBe(200);
    expect(await readJson<CardLotList>(response)).toEqual({ items: [] });
  });
});

describe('lotes e unidades', () => {
  it('cria o lote com as séries dadas e conta as unidades', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1', 'S-2', 'S-3']);
    expect(lot.unitsTotal).toBe(3);
    expect(lot.unitsInStock).toBe(3);
    expect(lot.unitsAssigned).toBe(0);
    expect(lot.units.map((unit) => unit.serial)).toEqual(['S-1', 'S-2', 'S-3']);
    expect(lot.units.every((unit) => unit.status === 'stock' && unit.companyId === null)).toBe(true);
  });

  it('recusa uma referência de lote já usada', async () => {
    signIn('u_marta');
    const lot = await createLot();
    const repeated = await api('POST', '/api/card-lots', {
      reference: lot.reference,
      supplier: 'Outro',
      chipModel: 'NTAG213',
    });
    expect(repeated.status).toBe(409);
    expect(await errorCode(repeated)).toBe('lot_reference_taken');
  });

  it('acrescenta séries ao lote e ignora as que já lá estão', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1']);
    const response = await api('POST', `/api/card-lots/${lot.id}/units`, { serials: ['S-1', 'S-2'] });
    expect(response.status).toBe(200);
    const updated = await readJson<CardLotDetail>(response);
    expect(updated.units.map((unit) => unit.serial)).toEqual(['S-1', 'S-2']);
  });

  it('um lote que não existe dá 404', async () => {
    signIn('u_marta');
    expect(await errorCode(await api('GET', '/api/card-lots/lot_nao_existe'))).toBe('not_found');
  });
});

describe('atribuição de unidades', () => {
  it('atribui a unidade a um cliente e passa a mostrá-lo', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1']);
    const unitId = lot.units[0]!.id;
    const response = await api('POST', `/api/card-units/${unitId}/assign`, { companyId: 'co_acme' });
    expect(response.status).toBe(200);
    const unit = await readJson<CardUnit>(response);
    expect(unit).toMatchObject({ status: 'assigned', companyId: 'co_acme', companyName: 'Acme Moçambique' });
  });

  it('uma unidade só está atribuída a um cliente de cada vez', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1']);
    const unitId = lot.units[0]!.id;
    expect((await api('POST', `/api/card-units/${unitId}/assign`, { companyId: 'co_acme' })).status).toBe(200);
    const second = await api('POST', `/api/card-units/${unitId}/assign`, { companyId: 'co_beta' });
    expect(second.status).toBe(409);
    expect(await errorCode(second)).toBe('unit_not_available');
  });

  it('receber de volta fecha a atribuição e devolve a unidade ao armazém', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1']);
    const unitId = lot.units[0]!.id;
    await api('POST', `/api/card-units/${unitId}/assign`, { companyId: 'co_acme' });

    const released = await readJson<CardUnit>(
      await api('POST', `/api/card-units/${unitId}/release`, { status: 'returned' }),
    );
    expect(released).toMatchObject({ status: 'returned', companyId: null, companyName: null });

    // A atribuição não desaparece: fica fechada, com data.
    const assignments = getDb().cardAssignments.filter((entry) => entry.unitId === unitId);
    expect(assignments).toHaveLength(1);
    expect(assignments[0]!.releasedAt).not.toBeNull();

    // E a unidade devolvida pode voltar a ser vendida.
    expect((await api('POST', `/api/card-units/${unitId}/assign`, { companyId: 'co_beta' })).status).toBe(200);
  });

  it('não se recebe de volta o que não está atribuído', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1']);
    const response = await api('POST', `/api/card-units/${lot.units[0]!.id}/release`, { status: 'returned' });
    expect(response.status).toBe(409);
    expect(await errorCode(response)).toBe('unit_not_assigned');
  });

  it('atribuir a um cliente que não existe dá 404', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1']);
    const response = await api('POST', `/api/card-units/${lot.units[0]!.id}/assign`, { companyId: 'co_nao_existe' });
    expect(response.status).toBe(404);
  });

  it('regista na auditoria o lote, as séries, a atribuição e a devolução', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1']);
    const unitId = lot.units[0]!.id;
    await api('POST', `/api/card-lots/${lot.id}/units`, { serials: ['S-2'] });
    await api('POST', `/api/card-units/${unitId}/assign`, { companyId: 'co_acme' });
    await api('POST', `/api/card-units/${unitId}/release`, { status: 'damaged' });

    const actions = getDb().audit.map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'inventory.lot_created',
        'inventory.units_added',
        'inventory.unit_assigned',
        'inventory.unit_released',
      ]),
    );
  });
});

describe('GET /api/card-assignments', () => {
  it('cada organização vê só as unidades que lhe foram atribuídas', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-ACME', 'S-BETA']);
    const [acmeUnit, betaUnit] = lot.units;
    await api('POST', `/api/card-units/${acmeUnit!.id}/assign`, { companyId: 'co_acme' });
    await api('POST', `/api/card-units/${betaUnit!.id}/assign`, { companyId: 'co_beta' });

    signIn('u_ana');
    const response = await api('GET', '/api/card-assignments');
    expect(response.status).toBe(200);
    const list = await readJson<CardAssignmentList>(response);
    expect(list.items.map((item) => item.serial)).toEqual(['S-ACME']);
    // Nada do inventário da plataforma sai para o cliente: nem id de unidade, nem id de lote.
    expect(Object.keys(list.items[0]!).sort()).toEqual(
      ['assignedAt', 'cardId', 'cardLabel', 'id', 'lotReference', 'note', 'releasedAt', 'serial'].sort(),
    );
  });

  it('o operador da plataforma não tem organização, por isso não tem atribuições para ver', async () => {
    signIn('u_marta');
    const response = await api('GET', '/api/card-assignments');
    expect(response.status).toBe(403);
    expect(await errorCode(response)).toBe('forbidden');
  });
});

describe('passaporte do cartão', () => {
  it('liga uma unidade atribuída ao cartão do cliente e depois desliga-a', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-1']);
    await api('POST', `/api/card-units/${lot.units[0]!.id}/assign`, { companyId: 'co_acme' });

    signIn('u_ana');
    const assignments = await readJson<CardAssignmentList>(await api('GET', '/api/card-assignments'));
    const assignmentId = assignments.items[0]!.id;

    const linked = await api('POST', '/api/cards/c_paula/unit', { assignmentId });
    expect(linked.status).toBe(200);
    expect(await readJson<CardAssignment>(linked)).toMatchObject({
      serial: 'S-1',
      lotReference: lot.reference,
      cardId: 'c_paula',
    });

    // O passaporte passa a mostrar o plástico.
    const passport = await readJson<CardPassport>(await api('GET', '/api/cards/c_paula/passport'));
    expect(passport.unit).toMatchObject({ serial: 'S-1', lotReference: lot.reference });

    const unlinked = await api('POST', '/api/cards/c_paula/unit/unlink');
    expect(unlinked.status).toBe(200);
    expect((await readJson<CardAssignment>(unlinked)).cardId).toBeNull();

    // Desligada do cartão, a unidade continua a pertencer à organização.
    const after = await readJson<CardAssignmentList>(await api('GET', '/api/card-assignments'));
    expect(after.items.map((item) => item.serial)).toEqual(['S-1']);
  });

  it('um cartão sem plástico associado responde com `unit` a nulo, não com erro', async () => {
    signIn('u_ana');
    const response = await api('GET', '/api/cards/c_paula/passport');
    expect(response.status).toBe(200);
    expect(await readJson<CardPassport>(response)).toMatchObject({ unit: null, history: [] });
  });

  it('não se liga ao cartão uma unidade de outra organização', async () => {
    signIn('u_marta');
    const lot = await createLot(['S-BETA']);
    await api('POST', `/api/card-units/${lot.units[0]!.id}/assign`, { companyId: 'co_beta' });
    const assignmentId = getDb().cardAssignments.at(-1)!.id;

    signIn('u_ana');
    const response = await api('POST', '/api/cards/c_paula/unit', { assignmentId });
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe('not_found');
  });
});

// Contrato do formulário público (T-BE-30, ADR-0038). É a única escrita que um visitante sem sessão faz numa
// tabela de cliente: o que se fixa aqui é que o alvo vem do cartão e nunca da escolha do visitante, e que um
// campo livre não serve para enviar links a ninguém.
import { describe, expect, it } from 'vitest';
import { leadListQuerySchema, leadStatusRequestSchema, publicLeadRequestSchema } from './leads';

const token = 'a'.repeat(22);

describe('publicLeadRequestSchema', () => {
  it('aceita um contacto deixado pelo token do cartão', () => {
    const result = publicLeadRequestSchema.safeParse({ name: 'Ana Silva', email: 'ana@example.com', token });
    expect(result.success).toBe(true);
  });

  it('aceita o endereço do perfil como alvo, em vez do token', () => {
    const result = publicLeadRequestSchema.safeParse({ name: 'Ana Silva', phone: '+258841234567', slug: 'ana-silva' });
    expect(result.success).toBe(true);
  });

  it('sem email nem telefone não há contacto nenhum para devolver', () => {
    const result = publicLeadRequestSchema.safeParse({ name: 'Ana Silva', token });
    expect(result.success).toBe(false);
  });

  it('não deixa o visitante escolher o perfil nem a organização a que escreve', () => {
    // O alvo é resolvido no servidor a partir do cartão. Campos destes são retirados aqui e, no servidor, o
    // `forbidNonWhitelisted` do ValidationPipe recusa o pedido.
    const result = publicLeadRequestSchema.safeParse({
      name: 'Ana',
      email: 'ana@example.com',
      token,
      profileId: 'p_outro',
      companyId: 'co_outra',
      status: 'read',
    });
    expect(result.success).toBe(true);
    expect(Object.keys(result.data!).sort()).toEqual(['email', 'name', 'token']);
  });

  it('recusa um token ou um endereço de perfil com a forma errada', () => {
    expect(publicLeadRequestSchema.safeParse({ name: 'Ana', email: 'a@b.com', token: 'curto' }).success).toBe(false);
    expect(publicLeadRequestSchema.safeParse({ name: 'Ana', email: 'a@b.com', slug: 'Ana Silva' }).success).toBe(false);
  });

  it('recusa um telefone que não esteja em E.164 e um email inválido', () => {
    expect(publicLeadRequestSchema.safeParse({ name: 'Ana', phone: '841234567', token }).success).toBe(false);
    expect(publicLeadRequestSchema.safeParse({ name: 'Ana', email: 'ana@', token }).success).toBe(false);
  });

  it('recusa uma mensagem com links ou HTML: a caixa de entrada de alguém não é um canal de spam', () => {
    const base = { name: 'Ana', email: 'ana@example.com', token };
    expect(publicLeadRequestSchema.safeParse({ ...base, message: 'veja https://mau.example' }).success).toBe(false);
    expect(publicLeadRequestSchema.safeParse({ ...base, message: 'veja mau.example.com' }).success).toBe(false);
    expect(publicLeadRequestSchema.safeParse({ ...base, message: '<b>olá</b>' }).success).toBe(false);
    expect(publicLeadRequestSchema.safeParse({ ...base, message: 'Gostava de falar\nconsigo.' }).success).toBe(true);
  });

  it('aceita o campo-armadilha: quem o preenche é tratado no servidor, não recusado no contrato', () => {
    const result = publicLeadRequestSchema.safeParse({
      name: 'Ana',
      email: 'ana@example.com',
      token,
      website: 'http://robot.example',
    });
    expect(result.success).toBe(true);
  });
});

describe('leadListQuerySchema', () => {
  it('aceita filtrar por estado e por perfil', () => {
    expect(leadListQuerySchema.safeParse({ status: 'new', profileId: 'p_1' }).success).toBe(true);
  });

  it('recusa um estado fora da lista fechada', () => {
    expect(leadListQuerySchema.safeParse({ status: 'inventado' }).success).toBe(false);
  });
});

describe('leadStatusRequestSchema', () => {
  it('aceita apenas os três estados', () => {
    for (const status of ['new', 'read', 'archived']) {
      expect(leadStatusRequestSchema.safeParse({ status }).success).toBe(true);
    }
    expect(leadStatusRequestSchema.safeParse({ status: 'spam' }).success).toBe(false);
  });
});

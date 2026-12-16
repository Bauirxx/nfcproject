// Consulta de TXT da verificação de posse (T-BE-31). O que se fixa aqui: o prefixo do registo, a junção dos
// pedaços de um TXT partido, e que uma falha de DNS é apenas «não verificado» — nunca um erro para o cliente.
import { describe, expect, it, vi } from 'vitest';

const resolveTxt = vi.hoisted(() => vi.fn<(name: string) => Promise<string[][]>>());
vi.mock('node:dns/promises', () => ({ resolveTxt }));

const { DnsService, VERIFICATION_PREFIX } = await import('./dns.service');

describe('DnsService.verificationRecords', () => {
  it('pergunta pelo TXT com o prefixo da plataforma', async () => {
    resolveTxt.mockResolvedValueOnce([['segredo']]);
    await new DnsService().verificationRecords('cartao.exemplo.co.mz');
    expect(resolveTxt).toHaveBeenCalledWith(`${VERIFICATION_PREFIX}.cartao.exemplo.co.mz`);
  });

  it('junta os pedaços de um registo partido, como o DNS manda', async () => {
    resolveTxt.mockResolvedValueOnce([['a1b2c3', 'd4e5f6']]);
    await expect(new DnsService().verificationRecords('exemplo.co.mz')).resolves.toEqual(['a1b2c3d4e5f6']);
  });

  it('devolve todos os registos encontrados, já sem espaços à volta', async () => {
    resolveTxt.mockResolvedValueOnce([[' outro '], ['segredo']]);
    await expect(new DnsService().verificationRecords('exemplo.co.mz')).resolves.toEqual(['outro', 'segredo']);
  });

  it('um domínio inexistente ou um DNS em baixo é lista vazia, não uma exceção', async () => {
    resolveTxt.mockRejectedValueOnce(Object.assign(new Error('queryTxt ENOTFOUND'), { name: 'Error' }));
    await expect(new DnsService().verificationRecords('nao-existe.test')).resolves.toEqual([]);
  });
});

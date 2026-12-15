// O diagnóstico de infraestrutura é só do operador da plataforma (ADR-0032, CLAUDE.md regra 2: negar por
// defeito). Expõe o IP de quem chama e os endereços internos da cadeia, por isso nenhum papel de cliente
// o pode ler.
import { HttpException } from '@nestjs/common';
import type { Role } from '@nfc-business/shared/constants';
import type { SessionUser } from '@nfc-business/shared/schemas';
import { describe, expect, it } from 'vitest';
import type { AuthedRequest } from '../common/auth.guard';
import { type Env } from '../config/env';
import { DiagnosticsController } from './diagnostics.controller';
import { SERVICES } from '@nfc-business/shared/constants';

function controller(hops = 3): DiagnosticsController {
  return new DiagnosticsController({ TRUST_PROXY_HOPS: hops } as Env);
}

function utilizador(role: Role): SessionUser {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Teste',
    email: 'teste@example.com',
    role,
    companyId: role === 'platform_admin' ? null : 'co_1234567890',
    companyName: null,
    services: [...SERVICES],
    mfaEnabled: true,
    mfaRequired: false,
  };
}

function pedido(user: SessionUser | undefined, forwardedFor?: string): AuthedRequest {
  return {
    user,
    ip: forwardedFor?.split(',')[0]?.trim() ?? '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
    headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor },
  } as unknown as AuthedRequest;
}

/** Estado e código de erro do contrato (`{ error: { code } }`), e não a mensagem por omissão do Nest. */
function recusa(chamada: () => unknown): { status: number; code: unknown } {
  try {
    chamada();
  } catch (erro) {
    if (!(erro instanceof HttpException)) throw erro;
    const corpo = erro.getResponse() as { error?: { code?: string } };
    return { status: erro.getStatus(), code: corpo.error?.code };
  }
  throw new Error('a chamada devia ter sido recusada');
}

describe('GET /api/diagnostics/forwarding', () => {
  it('o platform_admin lê a cadeia', () => {
    const resposta = controller(3).forwarding(pedido(utilizador('platform_admin'), '203.0.113.9, 198.51.100.7, 198.51.100.250'));
    expect(resposta.configuredHops).toBe(3);
    expect(resposta.forwardedFor).toEqual(['203.0.113.9', '198.51.100.7', '198.51.100.250']);
    expect(resposta.recommendedHops).toBe(3);
    expect(resposta.matchesConfigured).toBe(true);
  });

  it.each(['company_admin', 'company_editor', 'profile_owner'] as const)('%s recebe 403', (role) => {
    expect(recusa(() => controller().forwarding(pedido(utilizador(role))))).toEqual({
      status: 403,
      code: 'forbidden',
    });
  });

  it('sem sessão recebe 401', () => {
    expect(recusa(() => controller().forwarding(pedido(undefined)))).toEqual({
      status: 401,
      code: 'unauthenticated',
    });
  });

  it('assinala a divergência entre o configurado e o medido', () => {
    const resposta = controller(1).forwarding(pedido(utilizador('platform_admin'), '203.0.113.9, 198.51.100.7'));
    expect(resposta.recommendedHops).toBe(2);
    expect(resposta.matchesConfigured).toBe(false);
  });
});

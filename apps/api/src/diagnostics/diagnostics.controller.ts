// Diagnóstico de infraestrutura para o operador da plataforma (ADR-0032, tarefa T-BE-22).
import { Controller, Get, Inject, Req } from '@nestjs/common';
import { requirePermission } from '../common/access';
import type { AuthedRequest } from '../common/auth.guard';
import { ENV, type Env } from '../config/env';
import { describeForwarding, type ForwardingChain } from './forwarding';

@Controller('diagnostics')
export class DiagnosticsController {
  private readonly configuredHops: number;

  constructor(@Inject(ENV) env: Env) {
    this.configuredHops = env.TRUST_PROXY_HOPS;
  }

  /**
   * A cadeia de proxies tal como chega à aplicação, para confirmar o `TRUST_PROXY_HOPS` por medição
   * (ADR-0032). Só `platform_admin`: expõe o IP de quem chama e os endereços internos da infraestrutura.
   *
   * Confirmar com dois pedidos a partir do mesmo sítio:
   *   1. sem cabeçalho — `recommendedHops` é o valor a configurar e `resolvedIp` tem de ser o IP real;
   *   2. com `-H 'X-Forwarded-For: 1.2.3.4'` — `forwardedFor` mostra a entrada forjada à cabeça e
   *      `resolvedIp` tem de continuar a ser o IP real. Se devolver `1.2.3.4`, a cadeia é forjável.
   */
  @Get('forwarding')
  forwarding(@Req() req: AuthedRequest): ForwardingChain {
    requirePermission(req, 'platform.diagnostics');
    return describeForwarding({
      configuredHops: this.configuredHops,
      socketAddress: req.socket.remoteAddress ?? null,
      forwardedForHeader: req.headers['x-forwarded-for'],
      resolvedIp: req.ip ?? null,
    });
  }
}

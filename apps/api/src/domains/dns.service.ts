import { resolveTxt } from 'node:dns/promises';
import { Injectable, Logger } from '@nestjs/common';

/** Prefixo do registo TXT que prova a posse do domínio (T-BE-31). */
export const VERIFICATION_PREFIX = '_nfc-business';

/**
 * Consulta de registos TXT, isolada num serviço para a verificação de posse ser testável sem rede.
 *
 * Não é um pedido HTTP: é uma consulta de DNS, e por isso não há aqui nenhum risco de SSRF. O que há é o
 * risco de a plataforma ser usada como gerador de consultas DNS, e por isso a verificação é limitada por
 * organização no controlador.
 */
@Injectable()
export class DnsService {
  private readonly logger = new Logger('Dns');

  /** Valores TXT de `_nfc-business.<hostname>`; lista vazia se o registo não existir ou o DNS falhar. */
  async verificationRecords(hostname: string): Promise<string[]> {
    try {
      const records = await resolveTxt(`${VERIFICATION_PREFIX}.${hostname}`);
      // Cada registo pode vir partido em pedaços; o DNS junta-os por concatenação.
      return records.map((chunks) => chunks.join('').trim());
    } catch (error) {
      // Domínio inexistente, sem registo ou DNS em baixo: para a verificação é tudo o mesmo caso.
      this.logger.debug(`TXT de ${hostname} indisponível: ${(error as Error).name}`);
      return [];
    }
  }
}

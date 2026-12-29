// Descarga do aviso de pagamento em PDF (T-BE-38).
//
// Não passa pelo cliente de API normal porque esse espera JSON. É um GET: não leva cabeçalho de CSRF, mas
// leva os cookies da sessão (`credentials: 'include'`), e é no servidor que a posse é verificada.
import { endpoints } from '@/shared/api/endpoints';
import { downloadBlob } from '@/shared/lib/download';

export async function downloadInvoicePdf(invoiceId: string, reference: string): Promise<void> {
  const response = await fetch(endpoints.billing.invoicePdf(invoiceId), {
    credentials: 'include',
    headers: { Accept: 'application/pdf' },
  });
  if (!response.ok) throw new Error('invoice_pdf_failed');
  const blob = await response.blob();
  // A referência vem do servidor e tem formato fechado, mas o nome do ficheiro passa pelo sistema de
  // ficheiros do visitante: tudo o que não seja letra, algarismo, hífen ou ponto é substituído.
  const seguro = reference.replace(/[^A-Za-z0-9._-]/g, '-');
  downloadBlob(blob, `aviso-${seguro}.pdf`);
}

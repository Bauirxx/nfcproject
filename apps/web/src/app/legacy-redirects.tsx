import { Navigate, useParams } from 'react-router';

/**
 * A secção «Empresas» passou a chamar-se «Clientes» (T-BE-28) e as rotas acompanharam o nome.
 * Os endereços antigos continuam a responder: quem tiver `/painel/empresas/...` nos favoritos ou
 * numa hiperligação antiga é reencaminhado para `/painel/clientes/...` em vez de bater na página
 * «não encontrada». A permissão é verificada na rota de destino, não aqui.
 */
export function RedirecionarEmpresas() {
  const resto = useParams()['*'];
  return <Navigate to={resto ? `/painel/clientes/${resto}` : '/painel/clientes'} replace />;
}

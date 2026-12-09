import { useCallback } from 'react';

interface UseRequireAuthOptions {
  isAuthenticated: boolean;
  onRequireAuth: (friendlyMessage?: string) => void;
}

/**
 * Action Guard para o Modo Visitante/Demonstração.
 * Intercepta qualquer ação de escrita ou interação real quando `!session`,
 * abrindo imediatamente a tela/modal de Cadastro e Login com mensagem amigável.
 */
export function useRequireAuth({ isAuthenticated, onRequireAuth }: UseRequireAuthOptions) {
  const requireAuthAction = useCallback(
    <TArgs extends unknown[]>(
      action: (...args: TArgs) => void | Promise<void>,
      friendlyMessage = 'Crie sua conta gratuita para salvar alterações e gerenciar sua barbearia.'
    ) => {
      return (...args: TArgs) => {
        if (!isAuthenticated) {
          onRequireAuth(friendlyMessage);
          return;
        }
        return action(...args);
      };
    },
    [isAuthenticated, onRequireAuth]
  );

  return {
    isAuthenticated,
    requireAuthAction,
  };
}

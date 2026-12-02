import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
  isPermissionError: boolean;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isPermissionError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = error.message || 'Erro inesperado na aplicação.';
    let isPermissionError = false;
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.error) {
        isPermissionError =
          parsed.error.toLowerCase().includes('permission') ||
          parsed.error.toLowerCase().includes('insufficient');
        message = `${parsed.error} (${parsed.operationType ?? 'operação'} em ${parsed.path ?? 'Firestore'})`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, errorMessage: message, isPermissionError };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div className="space-y-2 flex-1">
                <h2 className="text-base font-semibold text-slate-900">
                  {this.state.isPermissionError
                    ? 'Acesso negado pelas regras de segurança'
                    : 'Ocorreu um erro ao processar a solicitação'}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {this.state.isPermissionError
                    ? 'Seu perfil atual não possui permissão para executar esta operação no Firestore. Verifique o perfil atribuído com o Admin PCP.'
                    : 'Não foi possível concluir a operação. Recarregue a interface para continuar.'}
                </p>
                <div className="bg-slate-50 border border-slate-200 rounded p-3 text-xs font-mono text-slate-700 break-words">
                  {this.state.errorMessage}
                </div>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Recarregar sistema
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

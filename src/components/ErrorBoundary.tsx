import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
  captureGlobalErrors?: boolean;
  startupError?: string | null;
}

interface State {
  hasError: boolean;
  errorMessage: string;
  errorDetails: string | null;
  isPermissionError: boolean;
}

function parseErrorInfo(rawMessage: string, stack?: string | null): State {
  let message = rawMessage || 'Erro inesperado na aplicação.';
  let isPermissionError = false;
  try {
    const parsed = JSON.parse(rawMessage) as {
      error?: string;
      operationType?: string;
      path?: string;
    };
    if (parsed && parsed.error) {
      isPermissionError =
        parsed.error.toLowerCase().includes('permission') ||
        parsed.error.toLowerCase().includes('insufficient');
      message = `${parsed.error} (${parsed.operationType ?? 'operação'} em ${parsed.path ?? 'Firestore'})`;
    }
  } catch {
    // Plain error message
  }
  return {
    hasError: true,
    errorMessage: message,
    errorDetails: stack ? stack.slice(0, 1200) : null,
    isPermissionError,
  };
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = props.startupError
      ? parseErrorInfo(props.startupError)
      : { hasError: false, errorMessage: '', errorDetails: null, isPermissionError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return parseErrorInfo(error?.message || String(error), error?.stack);
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught:', error, info);
    if (info.componentStack && !this.state.errorDetails) {
      this.setState({ errorDetails: info.componentStack.trim().slice(0, 1200) });
    }
  }

  componentDidMount(): void {
    if (this.props.captureGlobalErrors) {
      window.addEventListener('error', this.handleWindowError);
      window.addEventListener('unhandledrejection', this.handleUnhandledRejection);
    }
  }

  componentWillUnmount(): void {
    if (this.props.captureGlobalErrors) {
      window.removeEventListener('error', this.handleWindowError);
      window.removeEventListener('unhandledrejection', this.handleUnhandledRejection);
    }
  }

  private handleWindowError = (event: ErrorEvent): void => {
    // Ignore benign ResizeObserver browser notifications
    if (event.message && event.message.includes('ResizeObserver loop')) {
      return;
    }
    const err = event.error instanceof Error ? event.error : null;
    const message = err?.message || event.message || 'Erro de execução não tratado.';
    console.error('Global error captured by ErrorBoundary:', event.error || event.message);
    this.setState(parseErrorInfo(message, err?.stack));
  };

  private handleUnhandledRejection = (event: PromiseRejectionEvent): void => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Erro assíncrono não tratado.';
    // Ignore benign HMR / WebSocket noise
    if (message.toLowerCase().includes('websocket')) {
      return;
    }
    console.error('Unhandled promise rejection captured by ErrorBoundary:', reason);
    this.setState(parseErrorInfo(message, reason instanceof Error ? reason.stack : null));
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-xl w-full bg-white border border-slate-200 rounded-lg p-6 shadow-sm">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div className="space-y-3 flex-1 min-w-0">
                <h2 className="text-base font-semibold text-slate-900">
                  {this.state.isPermissionError
                    ? 'Acesso negado pelas regras de segurança'
                    : 'Erro ao carregar a aplicação'}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {this.state.isPermissionError
                    ? 'Seu perfil atual não possui permissão para executar esta operação no Firestore. Verifique o perfil atribuído com a Administração PCP.'
                    : 'A interface encontrou um erro inesperado e interrompeu a renderização para evitar tela em branco.'}
                </p>
                <div className="bg-red-50/70 border border-red-200 rounded p-3 text-xs font-mono text-red-900 break-words">
                  {this.state.errorMessage}
                </div>
                {this.state.errorDetails && (
                  <details className="text-xs text-slate-600">
                    <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900">
                      Ver detalhes técnicos
                    </summary>
                    <pre className="mt-2 p-2.5 bg-slate-100 border border-slate-200 rounded text-[11px] font-mono text-slate-700 overflow-x-auto whitespace-pre-wrap break-words max-h-48">
                      {this.state.errorDetails}
                    </pre>
                  </details>
                )}
                <div className="pt-1">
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

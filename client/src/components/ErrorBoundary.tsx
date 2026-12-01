import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, Droplets, Home, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected application error occurred.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught UI error:', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleBackHome = () => {
    this.setState({ hasError: false, errorMessage: '' });
    window.location.assign('/');
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-slate-50 flex items-center justify-center p-4">
          <div
            role="alert"
            className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-blood-200 p-6 sm:p-8 text-center space-y-6"
          >
            <div className="flex flex-col items-center space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-blood-100 border border-blood-200 flex items-center justify-center">
                <AlertTriangle className="w-8 h-8 text-blood-700" aria-hidden="true" />
              </div>
              <div className="inline-flex items-center space-x-1.5 bg-blood-50 border border-blood-200 text-blood-800 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider">
                <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
                <span>RaktSetu Recovery</span>
              </div>
            </div>

            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                Something went wrong
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                We hit an unexpected display error. Your blood requests and donor data remain safely stored on the server.
              </p>
              {this.state.errorMessage && (
                <p className="text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-xl px-3.5 py-2.5 break-words">
                  {this.state.errorMessage}
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={this.handleReload}
                className="flex-1 inline-flex items-center justify-center space-x-2 bg-blood-700 hover:bg-blood-800 text-white font-black px-5 py-3.5 rounded-xl text-sm shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blood-700"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Reload Page</span>
              </button>
              <button
                type="button"
                onClick={this.handleBackHome}
                className="flex-1 inline-flex items-center justify-center space-x-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold px-5 py-3.5 rounded-xl text-sm border border-slate-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-800"
              >
                <Home className="w-4 h-4" aria-hidden="true" />
                <span>Back to Home</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State { failed: boolean }

export default class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unexpected application error', error, info);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="min-h-screen bg-slate-50 px-4 flex items-center justify-center">
        <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600">
            <i className="ri-error-warning-line text-2xl"></i>
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">The page could not be displayed</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">Refresh the application. If the problem continues, contact the support team.</p>
          <div className="mt-6 flex gap-3">
            <button type="button" onClick={() => { window.location.href = '/'; }} className="flex-1 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700">Go Home</button>
            <button type="button" onClick={() => window.location.reload()} className="flex-1 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white">Refresh</button>
          </div>
        </section>
      </main>
    );
  }
}


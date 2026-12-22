import { BrowserRouter } from "react-router-dom";
import { AppRoutes } from "./router";
import { I18nextProvider } from "react-i18next";
import i18n from "./i18n";
import { AuthProvider } from "./hooks/useAuth";
import { SidebarProvider } from "./contexts/SidebarContext";
import { FeedbackModalProvider } from "./contexts/FeedbackModalContext";
import { BusinessProvider } from "./contexts/BusinessContext";
import { SubscriptionProvider } from "./contexts/SubscriptionContext";
import { useEffect } from "react";
import GlobalErrorBanner from "./components/feature/GlobalErrorBanner";
import TooltipLayer from "./components/ui/TooltipLayer";
import RouteMeta from "./router/RouteMeta";
import { reportAppError } from "./lib/appErrors";

function App() {
  useEffect(() => {
    // Failures nobody caught: log the details, show a calm general message.
    const GENERAL = 'Something went wrong. Please try again. If it keeps happening, refresh the page.';
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      console.error('Unhandled failure', event.reason);
      reportAppError('Something went wrong', event.reason, { fallback: GENERAL });
    };
    const onWindowError = (event: ErrorEvent) => {
      console.error('Unhandled error', event.error ?? event.message);
      // Browser noise that doesn't affect anything the person is doing.
      if (/ResizeObserver loop/i.test(String(event.message ?? ''))) return;
      // Script errors are always code faults, never something to read out to people.
      reportAppError('Something went wrong', null, { fallback: GENERAL });
    };

    window.addEventListener('unhandledrejection', onUnhandledRejection);
    window.addEventListener('error', onWindowError);

    return () => {
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      window.removeEventListener('error', onWindowError);
    };
  }, []);

  return (
    <I18nextProvider i18n={i18n}>
      <BrowserRouter basename={__BASE_PATH__}>
        <AuthProvider>
          <BusinessProvider>
            <SubscriptionProvider>
              <SidebarProvider>
                <FeedbackModalProvider>
                  <GlobalErrorBanner />
                  <RouteMeta />
                  <AppRoutes />
                  <TooltipLayer />
                </FeedbackModalProvider>
              </SidebarProvider>
            </SubscriptionProvider>
          </BusinessProvider>
        </AuthProvider>
      </BrowserRouter>
    </I18nextProvider>
  );
}

export default App;

import { BrowserRouter } from "react-router-dom";
import { AppRoutes } from "./router";
import { I18nextProvider } from "react-i18next";
import i18n from "./i18n";
import { AuthProvider } from "./hooks/useAuth";
import { SidebarProvider } from "./contexts/SidebarContext";
import { FeedbackModalProvider } from "./contexts/FeedbackModalContext";
import { BusinessProvider } from "./contexts/BusinessContext";
import { useEffect } from "react";
import GlobalErrorBanner from "./components/feature/GlobalErrorBanner";
import { reportAppError } from "./lib/appErrors";

function App() {
  useEffect(() => {
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      reportAppError('Unexpected operation failure', event.reason);
    };
    const onWindowError = (event: ErrorEvent) => {
      reportAppError('Unexpected application error', event.error ?? event.message);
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
            <SidebarProvider>
              <FeedbackModalProvider>
                <GlobalErrorBanner />
                <AppRoutes />
              </FeedbackModalProvider>
            </SidebarProvider>
          </BusinessProvider>
        </AuthProvider>
      </BrowserRouter>
    </I18nextProvider>
  );
}

export default App;

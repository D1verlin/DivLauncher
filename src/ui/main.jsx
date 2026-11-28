import React from 'react';
import ReactDOM from 'react-dom/client';
import '@diverlin/uikit/styles';
import '@diverlin/uikit';
import '@diverlin/uikit/effects';
import App from './App';
import { I18nProvider } from './utils/i18n';
import { initLauncherTheme } from './components/dv/theme';
import './style.css';

initLauncherTheme();

ReactDOM.createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <App />
  </I18nProvider>
);

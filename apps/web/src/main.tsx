import './workspace/messenger/keepInvite';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './inspector/inspector.css';
import './sentinel/sentinel.css';
import { startVersionNotice } from './version/notice';
import './version/version.css';

const rootEl = document.getElementById('root');
if (rootEl === null) {
  throw new Error('DayFlow sentinel: #root element not found in index.html');
}

startVersionNotice();

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

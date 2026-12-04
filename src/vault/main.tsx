import React from 'react';
import ReactDOM from 'react-dom/client';
import '../ui/styles.css';
import { VaultApp } from './VaultApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <VaultApp />
  </React.StrictMode>
);

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/globals.css';
import { createDefaultRuntimeConfig } from './app/runtimeConfig';
import { createAppServices } from './app/createAppServices';

// 创建运行时配置和服务容器
const config = createDefaultRuntimeConfig({ dataSource: 'mock' });
const services = createAppServices(config);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App services={services} />
  </React.StrictMode>,
);

import { createDefaultRuntimeConfig, isChatRuntimeAvailable } from './app/runtimeConfig';
import { createAppServices } from './app/createAppServices';
import { AppShell } from './app/AppShell';

export default function App() {
  const config = createDefaultRuntimeConfig();
  const services = createAppServices(config);
  return <AppShell services={services} chatRuntimeAvailable={isChatRuntimeAvailable(config)} />;
}

import type { creationGateway } from './creation.js';

// No environment, configuration or CLI override. Only the isolated test
// module graph replaces this with a synthetic TLS client.
export const deploymentSocket: Parameters<typeof creationGateway>[0] = () => {
  throw new Error(
    'Soroban dispatch disabled pending host verification and review.',
  );
};

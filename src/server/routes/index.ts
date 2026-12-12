import { Router } from 'express';
import { coreRouter } from './coreRoutes.ts';
import { operationsRouter } from './operationsRoutes.ts';
import { financeComplianceRouter } from './financeComplianceRoutes.ts';
import { intelligenceAdminRouter } from './intelligenceAdminRoutes.ts';
import { telematicsRouter } from './telematicsRoutes.ts';
import { telematicsGatewayRouter } from './telematicsGatewayRoutes.ts';
import { openApiSpec, serveSwaggerUi } from '../openapi.ts';

export const apiV1Router = Router();

apiV1Router.get('/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});
apiV1Router.get('/docs', serveSwaggerUi);

apiV1Router.use(coreRouter);
apiV1Router.use(operationsRouter);
apiV1Router.use(financeComplianceRouter);
apiV1Router.use(intelligenceAdminRouter);
apiV1Router.use(telematicsRouter);
apiV1Router.use(telematicsGatewayRouter);

apiV1Router.use((_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

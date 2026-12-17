import { Router } from 'express';
import { coreRouter } from './coreRoutes.ts';
import { operationsRouter } from './operationsRoutes.ts';
import { financeComplianceRouter } from './financeComplianceRoutes.ts';
import { complianceRouter } from './complianceRoutes.ts';
import { intelligenceAdminRouter } from './intelligenceAdminRoutes.ts';
import { telematicsRouter } from './telematicsRoutes.ts';
import { telematicsGatewayRouter } from './telematicsGatewayRoutes.ts';
import { telematicsOtaRouter } from './telematicsOtaRoutes.ts';
import { telematicsPidRouter } from './telematicsPidRoutes.ts';
import { routePlanRouter } from './routePlanRoutes.ts';
import { openApiSpec, serveSwaggerUi } from '../openapi.ts';
import { apiErrorHandler } from '../errors.ts';

export const apiV1Router = Router();

apiV1Router.get('/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});
apiV1Router.get('/docs', serveSwaggerUi);

apiV1Router.use(coreRouter);
apiV1Router.use(operationsRouter);
apiV1Router.use(financeComplianceRouter);
apiV1Router.use(complianceRouter);
apiV1Router.use(intelligenceAdminRouter);
apiV1Router.use(telematicsRouter);
apiV1Router.use(telematicsGatewayRouter);
apiV1Router.use(telematicsOtaRouter);
apiV1Router.use(telematicsPidRouter);
apiV1Router.use(routePlanRouter);

apiV1Router.use((req, res) => {
  res.status(404).json({
    error: 'API endpoint not found',
    code: 'NOT_FOUND',
    requestId: req.requestId || 'unknown',
  });
});

apiV1Router.use(apiErrorHandler);
